"use strict";

const net = require("node:net");

const { MessageStream } = require("./framing.js");

const PAIR_METHOD = "ttyx/pair";
const PAIR_ID = 0;
const DEFAULT_TIMEOUT = 10000;

class PairingError extends Error {}

function parseAddress(address) {
  if (typeof address !== "string") return null;
  const value = address.trim();
  const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(value);
  const match = bracketed ?? /^([^:]+):(\d+)$/.exec(value);
  if (!match) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: match[1], port };
}

function pairWithRelay({
  address,
  root,
  connect = (target) => net.connect(target),
  timeout = DEFAULT_TIMEOUT,
}) {
  const target = parseAddress(address);
  if (!target) {
    return Promise.reject(
      new PairingError(`invalid relay address: ${address}`),
    );
  }
  return new Promise((resolve, reject) => {
    const stream = new MessageStream(connect(target));
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.onMessage(null);
      if (error) {
        stream.close();
        reject(error);
      } else {
        resolve(stream);
      }
    };
    const timer = setTimeout(
      () =>
        finish(new PairingError("relay did not answer the pairing request")),
      timeout,
    );
    stream.onClose(() =>
      finish(new PairingError("relay closed the connection before pairing")),
    );
    stream.onMessage((message) => {
      if (!message || message.id !== PAIR_ID) return;
      if (message.error) {
        finish(
          new PairingError(
            message.error.message ?? "relay rejected the pairing",
          ),
        );
        return;
      }
      finish(null);
    });
    stream.send({
      jsonrpc: "2.0",
      id: PAIR_ID,
      method: PAIR_METHOD,
      params: { root },
    });
  });
}

module.exports = {
  PAIR_ID,
  PAIR_METHOD,
  PairingError,
  pairWithRelay,
  parseAddress,
};
