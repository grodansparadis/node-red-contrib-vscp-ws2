'use strict';

const Client = require('node-vscp-ws2');
const vscp = require('node-vscp');

function validateFilter(filter) {
  const fields = {
    filterPriority: 7, maskPriority: 7,
    filterClass: 65535, maskClass: 65535,
    filterType: 65535, maskType: 65535
  };
  for (const [key, value] of Object.entries(filter)) {
    if (key === 'filterGuid' || key === 'maskGuid') {
      if (typeof value !== 'string' || !/^(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/i.test(value)) {
        throw new Error('Invalid filter GUID: ' + key);
      }
    } else if (!Object.hasOwn(fields, key) || !Number.isInteger(value) || value < 0 || value > fields[key]) {
      throw new Error('Invalid filter field: ' + key);
    }
  }
}

module.exports = function(RED) {
  function Server(config) {
    RED.nodes.createNode(this, config);
    this.url = config.url;
    this.timeout = Number(config.timeout ?? 5000);
    this.retry = Number(config.retry ?? 5000);
    this.legacyEventKeys = config.legacyEventKeys === true;
  }
  RED.nodes.registerType('vscp-ws2-server', Server, {
    credentials: {
      username: {type: 'text'},
      password: {type: 'password'},
      vscpkey: {type: 'password'}
    }
  });

  function createConnection(node, config, receive) {
    const server = RED.nodes.getNode(config.server);
    let client;
    let retryTimer;
    let stopped = false;
    let ready = false;
    let work = Promise.resolve();

    let setupError;
    if (!server) setupError = 'VSCP WebSocket server is not configured';
    else if (typeof server.url !== 'string' || !/^wss?:\/\//i.test(server.url) ||
             !Number.isSafeInteger(server.timeout) || server.timeout < 1 ||
             !Number.isSafeInteger(server.retry) || server.retry < 1) {
      setupError = 'Invalid VSCP WebSocket server URL, timeout, or retry interval';
    } else if (!server.credentials || typeof server.credentials.vscpkey !== 'string' ||
               !/^[0-9a-f]{32}$/i.test(server.credentials.vscpkey)) {
      setupError = 'VSCP key must contain exactly 32 hexadecimal characters';
    }
    if (setupError) {
      node.status({fill: 'red', shape: 'ring', text: 'invalid server configuration'});
      node.error(setupError);
      return {
        send: () => Promise.reject(new Error(setupError)),
        close: () => Promise.resolve()
      };
    }

    function reconnect() {
      ready = false;
      node.status({fill: 'red', shape: 'ring', text: 'disconnected'});
      if (!stopped && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          connect();
        }, server.retry);
      }
    }

    function connect() {
      if (stopped) return;
      node.status({fill: 'yellow', shape: 'ring', text: 'connecting'});
      const credentials = server.credentials || {};
      const current = new Client({
        url: server.url,
        username: credentials.username,
        password: credentials.password,
        vscpkey: credentials.vscpkey,
        timeout: server.timeout,
        legacyEventKeys: server.legacyEventKeys
      });
      client = current;
      current.on('error', err => {
        if (!stopped && client === current) node.error(err);
      });
      current.on('event', event => {
        if (receive && !stopped && client === current) {
          try {
            // New JSON schema, timestamp_ns as a hex string
            const payload = node.output === 'string' ? event.toJSONObj() : event.toJSON();
            node.send({payload});
          } catch (err) {
            node.error(err);
          }
        }
      });
      current.on('disconnect', () => {
        if (client === current && !stopped) reconnect();
      });
      (async () => {
        try {
          await current.connect();
          if (stopped || client !== current) return;
          if (receive && config.filter && config.filter.trim()) {
            const filter = JSON.parse(config.filter);
            if (!filter || Array.isArray(filter) || typeof filter !== 'object') {
              throw new Error('Filter must be a JSON object');
            }
            validateFilter(filter);
            await current.setFilter(filter);
          }
          await current.open();
          if (stopped || client !== current || !current.isConnected()) return;
          ready = true;
          node.status({fill: 'green', shape: 'dot', text: 'connected'});
        } catch (err) {
          if (stopped || client !== current) return;
          node.error(err);
          ready = false;
          try {
            await current.disconnect();
          } catch (disconnectError) {
            node.error(disconnectError);
          }
          if (!stopped && client === current) reconnect();
        }
      })();
    }
    connect();

    return {
      send(payload) {
        if (!ready || !client || !client.isConnected()) {
          return Promise.reject(new Error('VSCP WebSocket is not connected'));
        }
        const current = client;
        const operation = work.then(async () => {
          if (!ready || client !== current || !current.isConnected()) {
            throw new Error('VSCP WebSocket is not connected');
          }
          if (payload === null || payload === undefined || Array.isArray(payload) ||
              (typeof payload !== 'string' && typeof payload !== 'object')) {
            throw new Error('Payload must be a VSCP event object or string');
          }
          let event;
          try {
            if (typeof payload === 'string' && payload.trim().startsWith('{')) {
              // Quote a numeric timestamp_ns so JSON.parse keeps its precision
              payload = JSON.parse(payload.replace(
                /("(?:timestamp_ns|timeStamp_ns|vscpTimeStamp_ns)"\s*:\s*)(\d+)/g, '$1"$2"'));
            }
            if (typeof payload === 'string' && payload.split(',').length < 7) {
              throw new Error('Event string must have at least seven fields');
            }
            if (typeof payload === 'object' &&
                (!payload || Array.isArray(payload) ||
                 (payload.vscpclass ?? payload.vscpClass ?? payload.class) === undefined ||
                 (payload.vscptype ?? payload.vscpType ?? payload.type) === undefined)) {
              throw new Error('Event object must include class and type');
            }
            event = payload instanceof vscp.Event ? payload : new vscp.Event(payload);
            if (!Number.isInteger(event.vscpclass) || event.vscpclass < 0 || event.vscpclass > 65535 ||
                !Number.isInteger(event.vscptype) || event.vscptype < 0 || event.vscptype > 65535) {
              throw new Error('Invalid VSCP class or type');
            }
            if (!Number.isInteger(event.head) || event.head < 0 || event.head > 65535 ||
                !Number.isInteger(event.obid) || event.obid < 0 || event.obid > 2 ** 32 - 1 ||
                typeof event.guid !== 'string' ||
                (event.guid !== '-' && !/^(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/i.test(event.guid)) ||
                !Array.isArray(event.data) ||
                event.data.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255) ||
                event.timestamp_ns < 0n || event.timestamp_ns > (1n << 64n) - 1n) {
              throw new Error('Invalid VSCP event fields');
            }
          } catch (err) {
            throw new Error('Invalid VSCP event: ' + String(err));
          }
          if (typeof payload === 'object' && payload.note !== undefined) {
            event.note = payload.note;
          }
          try {
            await current.sendEvent(event);
          } catch (err) {
            if (/timeout/i.test(err.message) && client === current) {
              ready = false;
              await current.disconnect();
            }
            throw err;
          }
        });
        work = operation.catch(() => {});
        return operation;
      },
      async close() {
        stopped = true;
        ready = false;
        clearTimeout(retryTimer);
        if (client) await client.disconnect();
      }
    };
  }

  function Input(config) {
    RED.nodes.createNode(this, config);
    this.output = config.output === 'string' ? 'string' : 'object';
    const connection = createConnection(this, config, true);
    this.on('close', (removed, done) => {
      connection.close().then(() => done(), done);
    });
  }

  function Output(config) {
    RED.nodes.createNode(this, config);
    const connection = createConnection(this, config, false);
    this.on('input', (msg, send, done) => {
      connection.send(msg.payload).then(() => done(), done);
    });
    this.on('close', (removed, done) => {
      connection.close().then(() => done(), done);
    });
  }

  RED.nodes.registerType('vscp-ws2-in', Input);
  RED.nodes.registerType('vscp-ws2-out', Output);
};
