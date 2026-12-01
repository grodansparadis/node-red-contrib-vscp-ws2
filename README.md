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
`vscpHead`, `vscpClass`, and other legacy event keys. `timestamp_ns` is sent
with them as well.

Each input or output node uses its own authenticated connection. On failure it
reports an error, shows disconnected status and retries. Outgoing messages are
not buffered while disconnected. Server authentication, sending, and filtering
require appropriate server-side privileges.

### Input

The input node opens a channel and emits the event in `msg.payload` in the
VSCP JSON format: `head`, `obid`, `timestamp_ns`, `class`, `type`, `guid` and
`data`, plus `note` when the event has one. `timestamp_ns` is the time in
nanoseconds since 1970-01-01 UTC as a hexadecimal string (it does not fit in a
JavaScript number; use `BigInt()` on it). By default the payload is an object;
set **Output** to *JSON string* to get it as a JSON string. Both can be sent
directly to the output node or used with node-vscp.

```json
{"head":0,"obid":0,"timestamp_ns":"0x18ed18e5c3aa6f00","class":10,"type":6,
 "guid":"FF:FF:FF:FF:FF:FF:FF:F5:00:00:00:00:00:02:00:00","data":[137,2,80]}
```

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
{"class":30,"type":5,"data":[0,0,0]}
```

The legacy key names (`vscpHead`, `vscpClass`, `vscpType`, `vscpObId`,
`vscpGuid`, `vscpData`, `vscpNote`, `vscpclass`, `vscptype`) and the legacy time
(`vscpDateTime`/`datetime` with `vscpTimeStamp`/`timestamp` in microseconds)
are also accepted. `timestamp_ns` can be a string (hex or decimal), a BigInt or
a number. Events are always sent with `timestamp_ns`.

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
