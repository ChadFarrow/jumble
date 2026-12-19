'use strict';
// A copy of vibe-kit's test-net/loopback-only.cjs (2026-12-19): keep the two
// files the same. Here vitest.config.ts loads it (setupFiles).
//
// Preload for a test server: node, next dev, next start, tsx.
//
//   NODE_OPTIONS="--require <this file>"                        loopback only (the default)
//   NODE_OPTIONS="--require <this file>" LOOPBACK_ONLY=read     public hosts may be read, not written to
//
// A test may post nothing to a public relay, BoostBox, podping or a webhook, not even from a throwaway
// key: other apps count what they see there (28 fake boost notes on 2026-12-18). Each refusal is one line
// on stderr. The first version comes from stablekraft-app (scripts/loopback-only.cjs). A repo may copy
// this file; it needs nothing else. It covers Node and its workers, not another program that the server
// starts (curl, workerd): use local-only.sh for those.
const net = require('node:net');
const dns = require('node:dns');
const http2 = require('node:http2');

const READ = process.env.LOOPBACK_ONLY === 'read';
const host = Symbol('loopback-only host');
const local = (h) => !h || /^(localhost|(.*\.)?localhost|127(\.\d+){3}|::1|\[::1\]|0\.0\.0\.0|::|::ffff:127(\.\d+){3})$/i.test(String(h));
const refusal = (what) => {
  console.warn(`loopback-only: refused ${what}`);
  return Object.assign(new Error(`loopback-only: this test may not reach ${what}`), { code: 'ECONNREFUSED' });
};

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect() passes its arguments already normalized, as one array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const to = first && typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (!local(to)) {
    if (!READ) {
      process.nextTick(() => this.destroy(refusal(to)));
      return this;
    }
    this[host] = to;
  }
  return connect.apply(this, args);
};

if (READ) {
  // Every write to a public host must be the head of a GET, HEAD or OPTIONS request: no body, no
  // WebSocket, no other protocol (a remote database). podping and the Podcast Index notice are a GET.
  const READS = /^(GET|HEAD|OPTIONS) (\S+) HTTP\/1\.[01]\r\n/;
  const asText = (chunk) => (typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('latin1'));
  // The reason to stop a write, or null. _write and _writev see every path: write, end(body), cork, TLS.
  const stop = (socket, text) => {
    if (!socket[host] || !text) return null;
    const m = READS.exec(text);
    const upgrade = /\r\nupgrade:/i.test(text);
    if (m && !upgrade && !/podping|pubnotify/i.test(socket[host] + m[2])) return null;
    return refusal(`${upgrade ? 'WebSocket ' : /^[A-Z]+ /.exec(text)?.[0] ?? 'data '}${socket[host]}`);
  };
  const { _write, _writev } = net.Socket.prototype;
  net.Socket.prototype._write = function (chunk, encoding, done) {
    const why = stop(this, asText(chunk));
    return why ? done(why) : _write.call(this, chunk, encoding, done);
  };
  net.Socket.prototype._writev = function (chunks, done) {
    const why = stop(this, chunks.map((c) => asText(c.chunk)).join(''));
    return why ? done(why) : _writev.call(this, chunks, done);
  };
  const h2 = http2.connect;
  http2.connect = function (authority, ...rest) {
    const to = new URL(String(authority)).hostname;
    if (!local(to)) throw refusal(`HTTP/2 ${to}`);
    return h2.call(http2, authority, ...rest);
  };
} else {
  const lookup = dns.lookup;
  dns.lookup = function (name, options, callback) {
    if (local(name)) return lookup.call(dns, name, options, callback);
    const done = typeof options === 'function' ? options : callback;
    process.nextTick(() => done(refusal(name)));
  };
  const lookupAsync = dns.promises.lookup;
  dns.promises.lookup = (name, options) => (local(name) ? lookupAsync.call(dns.promises, name, options) : Promise.reject(refusal(name)));
}

if (!process.env.LOOPBACK_ONLY_QUIET) console.warn(`loopback-only: on${READ ? ' (read)' : ''}`);
