'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createDecipheriv} = require('node:crypto');
const {WebSocketServer} = require('ws');
const register = require('../src/vscp-ws2');

const protocol = 'ws2';
const key = '00112233445566778899AABBCCDDEEFF';
const sid = '0102030405060708090A0B0C0D0E0F10';
const guid = '00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:01';

function harness(url, filter, legacyEventKeys, vscpkey = key) {
  const types = {};
  const server = {url, timeout: 500, retry: 40,
    credentials: {username: 'user', password: 'pass', vscpkey}, legacyEventKeys};
  const RED = {nodes: {
    registerType(name, ctor, options) { types[name] = {ctor, options}; },
    getNode(id) { return id === 'server' ? server : null; },
    createNode(node) {
      const emitter = new EventEmitter();
      node.on = emitter.on.bind(emitter);
      node.emit = emitter.emit.bind(emitter);
      node.messages = [];
      node.errors = [];
      node.states = [];
      node.send = msg => node.messages.push(msg);
      node.error = err => node.errors.push(err);
      node.status = status => node.states.push(status.text);
    }
  }};
  register(RED);
  const input = new types[`vscp-${protocol}-in`].ctor({server: 'server', filter});
  const output = new types[`vscp-${protocol}-out`].ctor({server: 'server'});
  return {types, input, output};
}

function waitFor(predicate) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 3000;
    function check() {
      if (predicate()) resolve();
      else if (Date.now() > deadline) reject(new Error('Timed out waiting for condition'));
      else setTimeout(check, 10);
    }
    check();
  });
}

function closeNode(node) {
  return new Promise((resolve, reject) => node.emit('close', false, err => err ? reject(err) : resolve()));
}

function send(node, payload) {
  return new Promise((resolve, reject) => node.emit('input', {payload}, () => {}, err => err ? reject(err) : resolve()));
}

test('authenticates, filters, receives, sends, reconnects and closes', async () => {
  const server = new WebSocketServer({port: 0});
  await new Promise(resolve => server.once('listening', resolve));
  const received = [];
  const commands = [];
  let connections = 0;
  server.on('connection', socket => {
    connections++;
    socket.send(JSON.stringify({type: '+', args: ['AUTH0', sid]}));
    socket.on('message', data => {
      const frame = JSON.parse(data.toString());
      commands.push(frame);
      if (frame.command === 'AUTH') {
        const decipher = createDecipheriv('aes-128-cbc', Buffer.from(key, 'hex'), Buffer.from(frame.args.iv, 'hex'));
        decipher.setAutoPadding(false);
        const text = Buffer.concat([decipher.update(Buffer.from(frame.args.crypto, 'hex')), decipher.final()])
          .toString().replace(/\0+$/, '');
        assert.equal(text, 'user:pass');
        socket.send(JSON.stringify({type: '+', command: 'AUTH'}));
      } else if (frame.command === 'SETFILTER') {
        socket.send(JSON.stringify({type: '+', command: 'SETFILTER'}));
      } else if (frame.command === 'OPEN') {
        socket.send(JSON.stringify({type: 'EVENT', event: {head: 0, class: 10, type: 6,
          obid: 0, timestamp_ns: '0x0', guid, data: [1, 2]}}));
        socket.send(JSON.stringify({type: '+', command: 'OPEN'}));
      } else if (frame.type === 'EVENT') {
        received.push(frame);
        socket.send(JSON.stringify(received.length === 2 ?
          {type: '-', command: 'EVENT', errcode: 7, errstr: 'Denied'} :
          {type: '+', command: 'EVENT'}));
      }
    });
  });
  const url = `ws://127.0.0.1:${server.address().port}/${protocol}`;
  const {types, input, output} = harness(url, '{"filterClass":10,"maskClass":65535}', true);
  try {
    assert.equal(types[`vscp-${protocol}-server`].options.credentials.vscpkey.type, 'password');
    await waitFor(() => input.states.includes('connected') && output.states.includes('connected'));
    assert.ok(commands.some(command => command.command === 'SETFILTER' &&
      command.args.filter_class === 10 && command.args.mask_class === 65535));
    await waitFor(() => input.messages.length > 0);
    assert.equal(input.messages[0].payload.class, 10);
    assert.deepEqual(input.messages[0].payload.data, [1, 2]);
    assert.equal(typeof input.messages[0].payload.timestamp_ns, 'string');
    await send(output, {vscpclass: 30, vscptype: 5, guid, data: [1, 2]});
    assert.equal(received[0].event.vscpClass, 30);
    assert.equal(received[0].event.vscpType, 5);
    await assert.rejects(send(output, {vscpclass: 30, vscptype: 5}), /Denied/);
    await assert.rejects(send(output, {}), /class and type/);
    await assert.rejects(send(output, {vscpclass: 30, vscptype: 5, data: [256]}), /Invalid VSCP event fields/);
    // A JSON string with a numeric timestamp_ns keeps its precision
    await send(output, '{"class":30,"type":5,"timestamp_ns":1796083200123456789}');
    assert.equal(received[2].event.timestamp_ns, '0x18ecf8278a67cd15');
    for (const socket of server.clients) socket.terminate();
    await waitFor(() => connections >= 4 && input.states.filter(s => s === 'connected').length >= 2 &&
      output.states.filter(s => s === 'connected').length >= 2);
  } finally {
    await Promise.all([closeNode(input), closeNode(output)]);
    await new Promise(resolve => server.close(resolve));
  }
});

test('missing configuration rejects sends and can close', async () => {
  const types = {};
  const RED = {nodes: {
    registerType(name, ctor) { types[name] = ctor; },
    getNode() { return null; },
    createNode(node) {
      const emitter = new EventEmitter();
      node.on = emitter.on.bind(emitter);
      node.emit = emitter.emit.bind(emitter);
      node.status = () => {};
      node.error = () => {};
    }
  }};
  register(RED);
  const output = new types[`vscp-${protocol}-out`]({});
  await assert.rejects(send(output, {}), /not configured/);
  await closeNode(output);
});

test('rejects a malformed key before connecting', async () => {
  const {input, output} = harness('ws://127.0.0.1:8884/ws2', '', false, '0011zz');
  await assert.rejects(send(output, {vscpclass: 1, vscptype: 1}), /32 hexadecimal/);
  assert.match(String(input.errors[0]), /32 hexadecimal/);
  await Promise.all([closeNode(input), closeNode(output)]);
});
