"use strict";

const { createRenderHandler } = require("../lib/hr-approve-action");

/* Background function: Netlify answers 202 at once and lets this run for up
   to 15 minutes. The -background name and config.background both mark it.
   Chromium files match hr-approve. A git production build of hr-artifact
   applies included_files; a static upload of public/ does not. */
exports.config = {
  background: true,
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

exports.handler = createRenderHandler();
exports.createRenderHandler = createRenderHandler;
