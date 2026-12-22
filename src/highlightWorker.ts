import { parentPort } from 'node:worker_threads';
import type { HighlightRequest, HighlightResponse } from './highlightClient.ts';
import { highlight } from './highlighter.ts';

parentPort!.on('message', async ({ source, path, theme }: HighlightRequest) => {
  let response: HighlightResponse;
  try {
    response = { result: await highlight(source, path, theme) };
  } catch (error) {
    response = { error: (error as Error).message };
  }
  parentPort!.postMessage(response);
});
