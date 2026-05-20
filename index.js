'use strict';

const { OmronEipClient, OmronEipError } = require('./src/client');
const { parseSysmacTags } = require('./src/sysmac');

module.exports = { OmronEipClient, OmronEipError, parseSysmacTags };
