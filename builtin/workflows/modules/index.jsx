import { Matt } from './Matt.jsx';
import { PStack } from '../PStack.jsx';
import { OpenSpec } from '../OpenSpec.jsx';
import mattStyle from './mattpocock.css';
import pstackStyle from './pstack.css';
import openSpecStyle from './openspec.css';

/** Each module owns its content and scoped theme; the shared page does not branch on workflow IDs. */
export const workflowModules = {
  mattpocock: { Component: Matt, stylesheet: mattStyle },
  pstack: { Component: PStack, stylesheet: pstackStyle },
  openspec: { Component: OpenSpec, stylesheet: openSpecStyle },
};
