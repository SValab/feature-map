'use strict';

const LIMIT = { sentences: 2, words: 60 };

const sentences = (text) => String(text || '').trim().split(/(?<=[.!?])\s+(?=[A-Z])/).filter(Boolean);
const words = (text) => String(text || '').trim().split(/\s+/).filter(Boolean);

const tooLong = (text) => sentences(text).length > LIMIT.sentences || words(text).length > LIMIT.words;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const andList = (items) => (items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`);

const cut = (text) => (text.length > 160 ? `${text.slice(0, 159)}…` : text);

module.exports = { LIMIT, sentences, words, tooLong, plural, andList, cut };
