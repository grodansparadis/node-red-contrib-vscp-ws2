'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {WebSocketServer} = require('ws');
const nodes = require('../src/vscp-ws2');

let runtime;
try {
  runtime = require.resolve('node-red');
} catch (err) {
  if (err.code !== 'MODULE_NOT_FOUND') throw err;
}
const helper = runtime ? require('node-red-node-test-helper') : null;
if (helper) helper.init(runtime);

test('nodes run in Node-RED with credentials and a wired flow',
  {timeout: 10000, skip: runtime ? false : 'Node-RED runtime not installed'}, async () => {
  const server = new WebSocketServer({port: 0});
  await new Promise(resolve => server.once('listening', resolve));
  let opened = 0;
  let sent;
  server.on('connection', socket => {
    socket.send(JSON.stringify({type: '+', args: ['AUTH0', '0102030405060708090A0B0C0D0E0F10']}));
    socket.on('message', data => {
      const frame = JSON.parse(data.toString());
      if (frame.command === 'AUTH') socket.send(JSON.stringify({type: '+', command: 'AUTH'}));
      else if (frame.command === 'OPEN') { opened++; socket.send(JSON.stringify({type: '+', command: 'OPEN'})); }
      else if (frame.type === 'EVENT') { sent = frame; socket.send(JSON.stringify({type: '+', command: 'EVENT'})); }
    });
  });
  await new Promise(resolve => helper.startServer(resolve));
  try {
    await helper.load(nodes, [
      {id: 'server', type: 'vscp-ws2-server', url: `ws://127.0.0.1:${server.address().port}/ws2`,
        timeout: 1000, retry: 1000},
      {id: 'in', type: 'vscp-ws2-in', server: 'server', wires: [['sink']]},
      {id: 'out', type: 'vscp-ws2-out', server: 'server', wires: []},
      {id: 'sink', type: 'helper'}
    ], {server: {username: 'user', password: 'pass', vscpkey: '00112233445566778899AABBCCDDEEFF'}});
    const sink = helper.getNode('sink');
    const event = new Promise(resolve => sink.once('input', resolve));
    const deadline = Date.now() + 3000;
    while (opened < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(opened, 2);
    for (const socket of server.clients) {
      socket.send(JSON.stringify({type: 'EVENT', event: {head: 0, class: 10, type: 6, obid: 0,
        timestamp_ns: '0x0', guid: '00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:01', data: [42]}}));
    }
    assert.equal((await event).payload.vscpclass, 10);
    helper.getNode('out').receive({payload: {vscpclass: 30, vscptype: 5}});
    while (!sent && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(sent && sent.event.class, 30);
    assert.equal(sent && sent.event.type, 5);
  } finally {
    await helper.unload();
    await new Promise(resolve => helper.stopServer(resolve));
    await new Promise(resolve => server.close(resolve));
  }
});
