"use strict";

const { createHandler } = require("../lib/hr-approve-action");

exports.config = {
  includedFiles: [
    "public/index.html",
    "public/hr-payroll-sheet.js",
    "public/hr-project-pay.js",
    "public/hr-ot-forms.js",
    "public/hr-decision-info.js",
    "public/hr-disburse.js",
    "public/hr-doc-approval.js",
    "public/separated-roster.json",
    "netlify/lib/fonts/DejaVuSans-subset.ttf",
    "netlify/lib/fonts/DejaVuSans-Bold-subset.ttf",
    "node_modules/@sparticuz/chromium/build/**",
    "node_modules/@sparticuz/chromium/package.json",
    "!node_modules/@sparticuz/chromium/bin/**",
    "node_modules/modern-tar/**",
    "node_modules/puppeteer-core/**",
  ],
};

exports.handler = createHandler();
exports.createHandler = createHandler;
