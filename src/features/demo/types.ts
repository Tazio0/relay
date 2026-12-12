import type { Action, ActionResult, DemoState } from '../../demo/state.ts';
import type { DemoModel } from '../../demo/model.ts';

export type Section = 'overview' | 'repositories' | 'graph' | 'impact' | 'recovery' | 'workboard' | 'releases';

export const SECTIONS: { id: Section; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'repositories', label: 'Repositories' },
  { id: 'graph', label: 'Dependency graph' },
  { id: 'impact', label: 'Impact' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'workboard', label: 'Workboard' },
  { id: 'releases', label: 'Releases' },
];

export type DispatchOptions = { focus?: string; go?: Section };
export type Dispatch = (action: Action, options?: DispatchOptions) => ActionResult;

export type SectionProps = {
  state: DemoState;
  model: DemoModel;
  baseline: DemoModel;
  dispatch: Dispatch;
  go: (section: Section, focusId?: string) => void;
};
