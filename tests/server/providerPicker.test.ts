import assert from 'node:assert/strict';
import { it } from 'node:test';
import { startGrant, finishGrant, grant, grantConfig } from '../../src/server/providerAuth.ts';
import { browse, normalizeRepo, gitlabSnapshot, gitlabAffectedResources, providerReader, publicProviderReader } from '../../src/server/providerRepos.ts';
import { afterSocialLogin, consentUrl, signInProviders } from '../../src/live/providers.ts';

const origin = 'https://relay.example';
const ctx = { origin, user:'test-account', provider:'gitlab' as const, config:{clientId:'client',clientSecret:'private-value',key:'x'.repeat(40)} };
const request = (state:string,cookie:string) => new Request(origin+'/api/providers/gitlab?code=returned&state='+state,{ headers:{ cookie:cookie.split(';')[0]! } });

it('limits authorization URLs and preserves invitation and workspace destinations',()=>{
  assert.deepEqual([...signInProviders], ['github']);
  assert.equal(afterSocialLogin('gitlab','/join'),'/join');
  assert.equal(afterSocialLogin('github','//other.example/'),'/app?pick=github');
  assert.equal(afterSocialLogin('gitlab','/app'),'/app?pick=gitlab');
  assert.equal(afterSocialLogin('github','/app/settings'),'/app/settings');
  assert.equal(consentUrl('github','https://github.com.attacker.test/login/oauth/authorize'),null);
  assert.equal(consentUrl('gitlab','https://gitlab.com/oauth/authorize?response_type=code'),'https://gitlab.com/oauth/authorize?response_type=code');
  assert.equal(grantConfig('gitlab',{GITLAB_CLIENT_ID:'id',GITLAB_CLIENT_SECRET:'secret'}),null);
});

it('requires matching state, user, provider and purpose, never returns the provider token to page code',async()=>{
  const {url,cookie}=startGrant(ctx,'00000000-0000-0000-0000-000000000001');
  const q=new URL(url).searchParams, state=q.get('state')!;
  assert.equal(q.get('scope'),'read_api');
  assert.equal(q.get('code_challenge_method'),'S256');
  assert.ok(!url.includes(ctx.config.clientSecret));
  assert.match(cookie,/HttpOnly; SameSite=Lax.*Secure/);
  let n=0;
  const exchange:typeof fetch=async (_url,init)=>{
    n++;
    assert.ok((init!.body as URLSearchParams).get('code_verifier'));
    return Response.json({access_token:'ephemeral-token',expires_in:7200});
  };
  const req=request(state,cookie);
  for (const fail of [await finishGrant(req,{...ctx,user:'someone-else'},exchange),await finishGrant(request('wrong',cookie),ctx,exchange)]) {
    assert.match(fail.headers.get('location')!,/consent=failed/);
  }
  assert.equal(n,0);
  const ok=await finishGrant(req,ctx,exchange);
  assert.equal(n,1);
  assert.equal(ok.status,303);
  assert.equal(ok.headers.get('location'),origin+'/app/00000000-0000-0000-0000-000000000001?tab=repositories&pick=gitlab');
  const result=ok.headers.getSetCookie().at(-1)!;
  assert.ok(!result.includes('ephemeral-token'));
  const authorized = request(state,result);
  assert.equal(grant(authorized,ctx),'ephemeral-token');
  assert.equal(grant(authorized,{...ctx,user:'someone-else'}),undefined);
  assert.equal(grant(authorized,{...ctx,provider:'github'}),undefined);
  assert.equal(grant(req,ctx),undefined);
});

it('normalizes nested GitLab groups, excludes archives and keeps unknown visibility private',async()=>{
  const repo={ id:4,path_with_namespace:'team/group/repo',default_branch:'main' };
  assert.equal(normalizeRepo(repo,'gitlab')?.visibility,'private');
  assert.equal(normalizeRepo({...repo,path_with_namespace:'group/../outside'},'gitlab'),null);
  const result=await browse('gitlab', async p=>{
    assert.match(p,/membership=true.*page=2$/);
    return [repo,{...repo,id:7,archived:true}];
  },2,null,1);
  assert.deepEqual(result.repos.map(r=>r.name),['team/group/repo']);
});
it('only lists GitHub repositories for installations in the current user response',async()=>{
  const read=async (path:string)=>path.includes('/repositories')?{repositories:[{id:8,full_name:'group/app'}]}:{installations:[{id:3,account:{login:'group'}}]};
  assert.equal((await browse('github',read,1,undefined,1)).repos[0]?.id,8);
  await assert.rejects(browse('github',read,1,10,1),/installation/);
});
it('maps changed paths on GitLab without storing file content or treating pipelines as approvals',async()=>{
  const head='d'.repeat(40), before='a'.repeat(40);
  const result=await gitlabSnapshot(async path=>{
    if(path.includes('/branches/')) return {commit:{id:head}};
    if(path.includes('/compare?')) return {diffs:[{old_path:'a.ts',new_path:'b.ts',diff:'sensitive code'}]};
    if(path.includes('/pipelines')) return [{status:'success',ref:'main',sha:head}];
    if(path.includes('/issues')) throw new Error('denied');
    return [];
  },{id:5,name:'team/project',branch:'main',visibility:'private'},before);
  assert.equal(result.head,head);
  assert.match(result.sources.find(s=>s.kind==='checks')!.scope_note,/success · main · d{12}/);
  assert.equal(result.complete,true);
  assert.deepEqual(result.changed,['a.ts','b.ts']);
  assert.ok(!JSON.stringify(result).includes('sensitive code'));
  assert.ok(result.sources.every(s=>s.state==='limited'));
  assert.equal(result.sources.find(s=>s.kind==='issues')?.last_success_at,null);
});
it('uses fixed API origins with no redirect or caching',async()=>{
  const get=providerReader('gitlab','token',async (url,init)=>{
    assert.equal(url,'https://gitlab.com/api/v4/projects/5');
    assert.equal(init?.redirect,'error');
    assert.equal(init?.cache,'no-store');
    return new Response(null,{status:401});
  });
  await assert.rejects(get('/projects/5'),/authorize/);
});

it('invalidates all active repository resources when GitLab comparison is incomplete',async()=>{
  const resources=[{id:'a',paths:['a.ts']},{id:'b',paths:['b.ts']},{id:'old',paths:['a.ts'],archivedAt:'yesterday'}];
  const repo={id:5,name:'team/project',branch:'main',visibility:'private' as const};
  for (const compare of [null,{diffs:[],compare_timeout:true},{diffs:[{old_path:'a.ts',new_path:'a.ts',collapsed:true}]}]) {
    const snapshot=await gitlabSnapshot(async path=>{
      if(path.includes('/branches/')) return {commit:{id:'b'.repeat(40)}};
      if(path.includes('/compare?')) { if(!compare) throw new Error('unavailable'); return compare; }
      return [];
    },repo,'a'.repeat(40));
    assert.equal(snapshot.complete,false);
    assert.deepEqual(gitlabAffectedResources(resources,snapshot),['a','b']);
  }
  assert.deepEqual(gitlabAffectedResources(resources,{complete:true,changed:['a.ts']}),['a']);
  assert.deepEqual(gitlabAffectedResources(resources,{complete:false,changed:[]}),['a','b']);
});

it('invalidates a failed or expired consent and binds grants to their registered application',async()=>{
  const {url,cookie}=startGrant(ctx,null);
  const state=new URL(url).searchParams.get('state')!;
  const req=request(state,cookie);
  for (const body of [{access_token:'test',expires_in:30},{access_token:'test',token_type:'unsupported'},
      {access_token:'test',error:'denied'},{access_token:'test',additional:'a'.repeat(33000)}]) {
    const result=await finishGrant(req,ctx,async()=>Response.json(body));
    assert.match(result.headers.get('location')!,/consent=failed/);
    const resets=result.headers.getSetCookie();
    assert.equal(resets.length,2);
    assert.ok(resets.every(c=>c.includes('Max-Age=0')));
  }
  const result=await finishGrant(req,ctx,async()=>Response.json({access_token:'test',token_type:'Bearer'}));
  const authorized=request(state,result.headers.getSetCookie().at(-1)!);
  assert.equal(grant(authorized,ctx),'test');
  assert.equal(grant(authorized,{...ctx,config:{...ctx.config,clientId:'new-client'}}),undefined);
});

it('rejects a successful GitLab pipeline for another request or an earlier commit', async () => {
  const head = 'b'.repeat(40);
  for (const pipeline of [{ref:'refs/merge-requests/7/merge',sha:head},{ref:'main',sha:'c'.repeat(40)}]) {
    let checked = '';
    const result = await gitlabSnapshot(async path => {
      if (path.includes('/branches/')) return {commit:{id:head}};
      if (!path.includes('/pipelines?')) return [];
      checked = path;
      return [{...pipeline,status:'success'}];
    }, {id:5,name:'team/project',branch:'main',visibility:'private'},head);
    assert.ok(checked.includes('sha='+head+'&ref=main'));
    const summary = result.sources.find(s=>s.kind==='checks')!;
    assert.equal(summary.last_success_at,null);
    assert.doesNotMatch(summary.scope_note,/success/);
  }
});

it('keeps anonymous reads separate from authenticated requests and refuses anonymous GraphQL', async () => {
  let calls = 0;
  const read = publicProviderReader('github', async (url,init) => {
    calls++;
    assert.equal(url,'https://api.github.com/repos/team/app');
    assert.equal(init?.credentials,'omit');
    assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).has('authorization'),false);
    return Response.json({id:12});
  });
  assert.deepEqual(await read('/repos/team/app'),{id:12});
  await assert.rejects(read('/graphql',{query:'query {}',variables:{}}),/forbidden/);
  assert.equal(calls,1);
  assert.throws(()=>providerReader('github',''),/authorize/);
});
