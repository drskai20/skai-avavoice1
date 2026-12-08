export function onRequest(context) {
  const url = new URL(context.request.url);
  return context.env.ASSETS.fetch(new Request(new URL("/studio", url.origin), context.request));
}
