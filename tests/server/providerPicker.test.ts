import assert from 'node:assert/strict';
import { it } from 'node:test';
import { startGrant, finishGrant, grant, grantConfig } from '../../src/server/providerAuth.ts';
import { browse, normalizeRepo, providerReader, publicProviderReader } from '../../src/server/providerRepos.ts';
import { afterSocialLogin, consentUrl, isProvider, providers, signInProviders } from '../../src/live/providers.ts';

const origin = 'https://relay.example';
const ctx = { origin, user:'test-account', provider:'github' as const, config:{clientId:'client',clientSecret:'private-value',key:'x'.repeat(40)} };
const request = (state:string,cookie:string) => new Request(origin+'/api/providers/github?code=returned&state='+state,{ headers:{ cookie:cookie.split(';')[0]! } });

it('limits authorization URLs and preserves invitation and workspace destinations',()=>{
  assert.deepEqual([...providers], ['github']);
  assert.deepEqual([...signInProviders], ['github', 'google', 'linkedin']);
  for (const [provider, url] of [
    ['google','https://accounts.google.com/o/oauth2/v2/auth'],
    ['linkedin','https://www.linkedin.com/oauth/v2/authorization'],
  ] as const) {
    assert.equal(isProvider(provider),false);
    assert.equal(afterSocialLogin(provider,'/app'),'/app');
    assert.equal(afterSocialLogin(provider,'/app#join'),'/app#join');
    assert.equal(afterSocialLogin(provider,'/join'),'/join');
    assert.equal(afterSocialLogin(provider,'/app/settings'),'/app/settings');
    assert.equal(afterSocialLogin(provider,'//attacker.example'),'/app');
    assert.equal(consentUrl(provider,url+'?state=state'),url+'?state=state');
    assert.equal(consentUrl(provider,url+'/different'),null);
    assert.equal(consentUrl(provider,url.replace('https://','https://name@')),null);
    assert.equal(consentUrl(provider,url.replace('.com/','.com.attacker.example/')),null);
    assert.equal(consentUrl(provider,url.replace('https:', 'http:')),null);
    assert.equal(consentUrl('github',url),null);
    assert.equal(consentUrl(provider,'https://github.com/login/oauth/authorize'),null);
  }
  assert.equal(afterSocialLogin('github','/join'),'/join');
  assert.equal(afterSocialLogin('github','//other.example/'),'/app?pick=github');
  assert.equal(afterSocialLogin('github','/app'),'/app?pick=github');
  assert.equal(afterSocialLogin('github','/app/settings'),'/app/settings');
  assert.equal(consentUrl('github','https://github.com.attacker.test/login/oauth/authorize'),null);
  assert.equal(consentUrl('github','https://github.com/login/oauth/authorize?response_type=code'),'https://github.com/login/oauth/authorize?response_type=code');
  assert.equal(grantConfig('github',{}),null);
});

it('requires matching state, user, origin and purpose, never returns the provider token to page code',async()=>{
  const {url,cookie}=startGrant(ctx,'00000000-0000-0000-0000-000000000001');
  const q=new URL(url).searchParams, state=q.get('state')!;
  assert.equal(q.get('scope'),null);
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
  assert.equal(ok.headers.get('location'),origin+'/app/00000000-0000-0000-0000-000000000001?tab=repositories&pick=github');
  const result=ok.headers.getSetCookie().at(-1)!;
  assert.ok(!result.includes('ephemeral-token'));
  const authorized = request(state,result);
  assert.equal(grant(authorized,ctx),'ephemeral-token');
  assert.equal(grant(authorized,{...ctx,user:'someone-else'}),undefined);
  assert.equal(grant(authorized,{...ctx,origin:'https://other.example'}),undefined);
  assert.equal(grant(req,ctx),undefined);
});

it('accepts owner/repository names and keeps unknown visibility private', () => {
  const repo = { id: 4, full_name: 'team/repo', default_branch: 'main' };
  assert.equal(normalizeRepo(repo, 'github')?.visibility, 'private');
  for (const full_name of ['team/group/repo', '../outside', 'team/..'])
    assert.equal(normalizeRepo({ ...repo, full_name }, 'github'), null);
  assert.equal(normalizeRepo({ ...repo, archived: true }, 'github'), null);
});
it('only lists GitHub repositories for installations in the current user response',async()=>{
  const read=async (path:string)=>path.includes('/repositories')?{repositories:[{id:8,full_name:'group/app'}]}:{installations:[{id:3,account:{login:'group'}}]};
  assert.equal((await browse('github',read,1,undefined,1)).repos[0]?.id,8);
  await assert.rejects(browse('github',read,1,10,1),/installation/);
});
it('uses fixed API origins with no redirect or caching',async()=>{
  const get=providerReader('github','token',async (url,init)=>{
    assert.equal(url,'https://api.github.com/repos/team/app');
    assert.equal(init?.redirect,'error');
    assert.equal(init?.cache,'no-store');
    return new Response(null,{status:401});
  });
  await assert.rejects(get('/repos/team/app'),/authorize/);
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
