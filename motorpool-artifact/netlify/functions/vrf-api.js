"use strict";

const { createHandler } = require("../lib/vrf-api");

exports.handler = createHandler();
exports.createHandler = createHandler;
