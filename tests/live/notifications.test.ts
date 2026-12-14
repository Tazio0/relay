import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialInbox, repositoryAlerts } from '../../src/live/notifications.ts';
import type { Snapshot } from '../../src/live/types.ts';

test('inbox reflects current scope, filters, real events and independent read state',()=>{
  const data = {
    repositories:[{id:'repo',full_name:'group/product'}],
    changes:[{id:'1',repository_id:'repo',kind:'push',summary:'New head',occurred_at:'2026-12-11'},
      {id:'hidden',repository_id:'other',kind:'push',summary:'Not visible',occurred_at:'2026-12-11'}],
    records:[{id:'2',release_id:'release',repository_id:'repo',outcome:'failure',revision:'abc123',started_at:'2026-12-13'}],
    restricted:[], gates:[],
    activity:[{id:3,repository_id:'repo',kind:'repository.connected',summary:'Connected',created_at:'2026-12-10'}],
    inbox:{...initialInbox,seen:['f:2']},
  } as unknown as Snapshot;
  assert.deepEqual(repositoryAlerts(data).map(r=>[r.key,r.read]),[['f:2',true],['c:1',false],['a:3',false]]);
  assert.deepEqual(repositoryAlerts({...data,restricted:['release']}).map(r=>r.key),['c:1','a:3']);
  assert.deepEqual(repositoryAlerts({...data,inbox:{...initialInbox,activity:false,changes:false}}).map(r=>r.key),['f:2']);
  assert.deepEqual(repositoryAlerts({...data,inbox:{...initialInbox,muted:['repo']}}),[]);
  assert.deepEqual(repositoryAlerts({...data,repositories:[]}),[]);
  assert.deepEqual(repositoryAlerts({...data,inbox:null}),[]);
});
