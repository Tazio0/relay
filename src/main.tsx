import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { analyzeImpact } from './engine/impact.js';
import { resources, dependencies } from './engine/example.js';
import './style.css';
function App() {
  const [changed, setChanged] = useState('schema');
  const [run, setRun] = useState(false);
  const result = run ? analyzeImpact(resources, dependencies, [changed]) : null;
  return <main><header><strong>relay<span>.</span></strong><small>ITERATION 0 / LOCAL PROTOTYPE</small></header><h1>Completion doesn't mean consistency.</h1><p>Trace the consequences of a change across connected project resources.</p><section><h2>Dependency engine</h2><p>Illustrative repository data. Live GitHub integration is not connected yet.</p><label htmlFor="resource">Changed resource</label><select id="resource" value={changed} onChange={e=>{setChanged(e.target.value);setRun(false)}}>{resources.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select><button onClick={()=>setRun(true)}>Analyze change</button>{result && <div aria-live="polite"><h3>{result.affected.length} resources potentially affected</h3><p>{result.complete?'Analysis complete':'Analysis budget exceeded; results are incomplete.'}</p>{result.affected.map(i=><article key={i.id}><strong>{resources.find(r=>r.id===i.id)?.label}</strong><small>{i.confidence} dependency · needs revalidation</small><p>{i.path.map(id=>resources.find(r=>r.id===id)?.label).join(' → ')}</p></article>)}</div>}</section></main>
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
