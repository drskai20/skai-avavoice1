import worker from "../../../cloudflare-worker/src/worker.js";

export function onRequest(context) {
  return worker.fetch(context.request, context.env, context);
}
