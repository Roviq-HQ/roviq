// Loaded with `node --require` by the e2e api-gateway only (docker/compose.e2e.yaml).
// Answers the Razorpay order and refund calls inside the process, so initiatePayment can be tested over HTTP
// without the internet. The SDK has no base-URL setting; a production one would exist only for this.
const http = require('node:http');
const https = require('node:https');

const PROVIDER_HOST = 'api.razorpay.com';
const KEY_ID = 'rzp_test_e2e_stub';
const orders = new Map();

function answer(method, path, keyId, body) {
  const refused = (status, description) => [
    status,
    { error: { code: 'BAD_REQUEST_ERROR', description } },
  ];
  if (keyId !== KEY_ID) return refused(401, 'Authentication failed');

  if (method === 'POST' && path === '/v1/orders') {
    const { amount, currency, receipt, notes } = JSON.parse(body);
    const order = {
      id: `order_e2e${String(orders.size + 1).padStart(6, '0')}`,
      entity: 'order',
      amount,
      amount_paid: 0,
      amount_due: amount,
      currency,
      receipt,
      notes,
      status: 'created',
    };
    orders.set(order.id, order);
    return [200, order];
  }
  if (method === 'POST' && /^\/v1\/payments\/\w+\/refund$/.test(path)) {
    return [200, { id: `rfnd_e2e${Date.now()}`, entity: 'refund', status: 'processed' }];
  }
  const order = method === 'GET' && orders.get(/^\/v1\/orders\/(\w+)$/.exec(path)?.[1]);
  return order ? [200, order] : refused(400, 'The id provided does not exist');
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const basic = (req.headers.authorization ?? '').replace(/^Basic /, '');
    const [keyId] = Buffer.from(basic, 'base64').toString().split(':');
    const path = req.url.split('?')[0];
    const [status, body] = answer(req.method, path, keyId, Buffer.concat(chunks).toString());
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
});
server.listen(0, '127.0.0.1').unref();

const request = https.request;
https.request = (...args) => {
  const [options] = args;
  if ((options.hostname ?? options.host) !== PROVIDER_HOST) return request(...args);
  return http.request(
    {
      method: options.method,
      path: options.path,
      headers: { ...options.headers },
      // Axios sends Basic credentials as `auth`.
      auth: options.auth,
      hostname: '127.0.0.1',
      port: server.address().port,
    },
    ...args.slice(1),
  );
};
