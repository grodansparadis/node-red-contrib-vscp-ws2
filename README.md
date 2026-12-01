# node-red-contrib-vscp-ws2

Node-RED input and output nodes for VSCP servers and nodes exposing the
[ws2 WebSocket interface](https://docs.vscp.org/spec/latest/#/vscp_websocket).

## Installation

Requires Node.js 18 or later and Node-RED 3 or later. Once
`node-vscp-ws2@1.0.0` and this package are published to npm, install via the
Node-RED palette manager, or from the Node-RED user directory:

```sh
npm install node-red-contrib-vscp-ws2
```

The client dependency is not yet available on npm. Publish it separately before
installing this package from npm.

## Configuration

Add a **VSCP ws2 in** or **VSCP ws2 out** node and create a server configuration.
Set the WebSocket URL (default `ws://localhost:8884/ws2`), username, password,
and shared VSCP key (32 hexadecimal characters for AES-128). Password and key
are Node-RED credentials, not flow properties. Set a Node-RED credential secret
and use `wss://` in production: the challenge exchange does not encrypt events.
The timeout and retry interval are in milliseconds.

Enable **Legacy events** when sending to an older ws2 server that requires
`vscpHead`, `vscpClass`, and other legacy event keys.

Each input or output node uses its own authenticated connection. On failure it
reports an error, shows disconnected status and retries. Outgoing messages are
not buffered while disconnected. Server authentication, sending, and filtering
require appropriate server-side privileges.

### Input

The input node opens a channel and emits an object in `msg.payload` with
`head`, `vscpclass`, `vscptype`, `obid`, `timestamp_ns` (hexadecimal string),
`guid`, and `data`. If the server supplies a note, `note` is included. This
format can be sent directly to the output node or used with node-vscp.

Optionally enter a JSON filter/mask object, for example:

```json
{"filterClass":10,"maskClass":65535}
```

The supported keys are `filterPriority`, `filterClass`, `filterType`,
`filterGuid`, `maskPriority`, `maskClass`, `maskType`, and `maskGuid`.
Unspecified values default to zero in the client. A filter must be accepted by
the server before the channel is opened.

### Output

The output node accepts a node-vscp event object, a JSON event string, or a
comma-separated VSCP event string in `msg.payload`. For example:

```json
{"vscpclass":30,"vscptype":5,"data":[0,0,0]}
```

The output waits for the server's event acknowledgement. Use a Catch node to
handle rejected events, invalid payloads, and sends while disconnected.
Connection errors without an associated message are reported to the Node-RED log.

## Development

After the client dependency is published, run `npm install` and `npm test`.
Tests use a local WebSocket server; no VSCP daemon is required. The Node-RED
runtime integration test is skipped if Node-RED is not installed. To run it,
make a separately installed Node-RED available to Node.js (for example via
`NODE_PATH`); Node-RED 5 requires Node.js 22.9 or later.

MIT licensed; see [LICENSE](./LICENSE).
