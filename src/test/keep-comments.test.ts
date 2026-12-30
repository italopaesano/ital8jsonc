/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { DroppedComment, EditedText } from '../index.js';
import { insertValue, parse, removeValue, renameKey, setValue, EVERYTHING } from './extended.js';
import { commonPart, edited } from '../impl/keep-comments.js';
import { Lines, readBox, readStyle, writeBox } from '../impl/layout.js';
import { addSlots, newItem, removeSlot } from '../impl/pieces.js';
import { readTree } from '../impl/strict.js';
import { Random, rounds } from './random.js';

/** The lines of a text, without the indentation they have in this file. */
function lines(strings: TemplateStringsArray): string {
	const all = strings.raw[0].split('\n').slice(1, -1);
	const indent = /^\t*/.exec(all[0])![0].length;
	return all.map(line => line.substring(indent)).join('\n');
}

function gives(result: EditedText, text: string, droppedComments: DroppedComment[] = []): void {
	assert.strictEqual(result.text, text);
	assert.deepStrictEqual(result.droppedComments, droppedComments);
	assert.strictEqual(result.changed, true);
}

function changesNothing(result: EditedText, text: string): void {
	assert.deepStrictEqual(result, { text, changed: false, droppedComments: [] });
}

suite('the rules about comments', () => {

	const text = lines`
		{
		  // SECTION: the server

		  // The port.
		  // Below 1024 it needs root.
		  "port": 8080, // default port
		  "host": { // about the host
		    "name": "localhost",
		    /* on every
		       interface */
		    "any": false
		  }
		}
	`;

	test('1. the comments right above a key are its own', () => {
		gives(removeValue(text, ['port']), lines`
			{
			  // SECTION: the server

			  "host": { // about the host
			    "name": "localhost",
			    /* on every
			       interface */
			    "any": false
			  }
			}
		`);
		gives(insertValue(text, ['first'], 1, { before: 'port' }), lines`
			{
			  // SECTION: the server

			  "first": 1,
			  // The port.
			  // Below 1024 it needs root.
			  "port": 8080, // default port
			  "host": { // about the host
			    "name": "localhost",
			    /* on every
			       interface */
			    "any": false
			  }
			}
		`);
	});

	test('1. also when it is a block on several lines', () => {
		gives(removeValue(text, ['host', 'any']), lines`
			{
			  // SECTION: the server

			  // The port.
			  // Below 1024 it needs root.
			  "port": 8080, // default port
			  "host": { // about the host
			    "name": "localhost"
			  }
			}
		`);
	});

	test('2. the comment beside a value is its own (jsonc-parser issue 125)', () => {
		gives(setValue('{\n  "host": "localhost",\n  "port": 8080 // default port\n}', ['debug'], true),
			'{\n  "host": "localhost",\n  "port": 8080, // default port\n  "debug": true\n}');
		gives(removeValue('{\n  "a": 1, // keep me\n  "b": 2\n}', ['b']), '{\n  "a": 1 // keep me\n}');
		gives(removeValue('{\n  "a": 1,\n  "b": 2 // bye\n}', ['b']), '{\n  "a": 1\n}');
	});

	test('2. between two values on the same line, the comma decides', () => {
		const inline = '[1 /* one */, /* two */ 2]';
		gives(removeValue(inline, [0]), '[/* two */ 2]');
		gives(removeValue(inline, [1]), '[1 /* one */]');
		gives(insertValue('[1 /* one */]', [-1], 2), '[1 /* one */, 2]');
		gives(insertValue('[1, /* one */]', [-1], 2), '[1 /* one */, 2,]');
	});

	test('3. an empty line separates: the comments above it are of nobody, and stay', () => {
		gives(removeValue('{\n  "a": 1,\n\n  // SECTION\n\n  // about b\n  "b": 2,\n  "c": 3\n}', ['b']),
			'{\n  "a": 1,\n\n  // SECTION\n\n  "c": 3\n}');
		gives(removeValue('{\n  // SECTION\n\n  "a": 1\n}', ['a']), '{\n  // SECTION\n}');
	});

	test('3. what is written below the last value stays there', () => {
		const tail = '{\n  "a": 1\n  // "old": 2\n}';
		gives(setValue(tail, ['b'], 2), '{\n  "a": 1,\n  "b": 2\n  // "old": 2\n}');
		gives(removeValue(tail, ['a']), '{\n  // "old": 2\n}');
		gives(setValue('{\n  // "old": 2\n}', ['b'], 2), '{\n  "b": 2\n  // "old": 2\n}');
	});

	test('4. the comment beside the bracket is of the object', () => {
		gives(insertValue(text, ['host', 'first'], 1, { before: 'name' }), text.replace('    "name"', '    "first": 1,\n    "name"'));
		gives(removeValue('{ // all\n  "a": 1\n}', ['a']), '{ // all\n}');
		gives(setValue('{ /* none */ }', ['a'], 1), '{ /* none */\n  "a": 1\n}');
	});

	test('5. the same holds for the elements of an array', () => {
		const list = lines`
			[
			  // about a
			  "a", // a, too
			  "b",
			  "c" // about c
			]
		`;
		gives(removeValue(list, [0]), '[\n  "b",\n  "c" // about c\n]');
		gives(removeValue(list, [2]), '[\n  // about a\n  "a", // a, too\n  "b"\n]');
		gives(insertValue(list, [0], 'z'), '[\n  "z",\n  // about a\n  "a", // a, too\n  "b",\n  "c" // about c\n]');
		gives(insertValue(list, [-1], 'z'), '[\n  // about a\n  "a", // a, too\n  "b",\n  "c", // about c\n  "z"\n]');
	});

	test('5. an element that changes place takes its comments along', () => {
		gives(setValue('[\n  // about a\n  "a", // a, too\n  "b",\n  "c" // about c\n]', [], ['c', 'b', 'a']),
			'[\n  "c", // about c\n  "b",\n  // about a\n  "a" // a, too\n]');
		gives(setValue('["a" /* A */, "b", /* C */ "c"]', [], ['c', 'a', 'b']), '[/* C */ "c", "a" /* A */, "b"]');
	});

	test('5. it goes on a line of its own if its comments need it', () => {
		gives(setValue('[1,\n  // about 2\n  2]', [], [2, 1]), '[\n  // about 2\n  2,\n  1]');
		gives(setValue('[1, 2, 3 // three\n]', [], [3, 1, 2]), '[\n  3, // three\n  1, 2\n]');
		gives(setValue('[1, 2, 3 // three\n]', [], [1, 3, 2]), '[1,\n  3, // three\n  2\n]');
		gives(setValue('[1, // one\n  2, 3]', [], [2, 1, 3]), '[2, 1, // one\n  3]');
	});

	test('5. among equal elements, the one that is still in its place', () => {
		const same = '[\n  1, // first\n  2,\n  1 // last\n]';
		gives(setValue(same, [], [2, 1]), '[\n  2,\n  1 // last\n]');
		gives(setValue(same, [], [1, 2]), '[\n  1, // first\n  2\n]');
	});

	test('5. in a long array too, only what is different is written again', () => {
		const items = Array.from({ length: 3000 }, (_, i) => i);
		const long = (numbers: number[]) => `[\n${numbers.map(i => `  // about ${i}\n  ${i}, // beside ${i}\n`).join('')}]`;
		const value = items.filter(i => i !== 7 && i !== 2990);
		value.splice(1500, 0, ...value.splice(20, 1)); // one goes far away
		const started = Date.now();
		gives(setValue(long(items), [], value), long(value));
		assert.ok(Date.now() - started < 5000, `it took ${Date.now() - started} ms`);
	});

	test('5. only what changes inside an element is written again', () => {
		const rules = lines`
			{
			  "rules": [
			    { "from": "/a", "to": "/b" }, // moved in 2024
			    {
			      "from": "/c", // the old shop
			      "to": "/d"
			    }
			  ]
			}
		`;
		gives(setValue(rules, ['rules'], [{ from: '/a', to: '/b' }, { from: '/c', to: '/shop' }]), rules.replace('/d', '/shop'));
		gives(setValue(rules, ['rules', 1, 'to'], '/shop'), rules.replace('/d', '/shop'));
		// a new one is written as the one it is put next to
		gives(insertValue(rules, ['rules', 0], { from: '/x', to: '/y' }),
			rules.replace('    { "from": "/a"', '    { "from": "/x", "to": "/y" },\n    { "from": "/a"'));
	});

	test('6. what cannot be kept is declared, with its place', () => {
		gives(setValue(text, ['host'], 'localhost'), lines`
			{
			  // SECTION: the server

			  // The port.
			  // Below 1024 it needs root.
			  "port": 8080, // default port
			  "host": "localhost"
			}
		`, [
			{ path: ['host'], text: '// about the host' },
			{ path: ['host', 'any'], text: '/* on every\n       interface */' }
		]);
		gives(setValue('{ "a": [\n  1, // one\n  2, // two\n  3\n] }', ['a'], [1, 7, 8, 3]), '{ "a": [\n  1, // one\n  7,\n  8,\n  3\n] }',
			[{ path: ['a', 1], text: '// two' }]);
		// what looks like a comment, in a string, is not
		gives(setValue('{ "a": ["/admin/**", "//x"] }', ['a'], 1), '{ "a": 1 }');
	});

	test('6. with a whole new object, each key keeps its comments', () => {
		const policy = lines`
			{
			  // why 429 and not 403: it is temporary
			  "status": 429,
			  "retryAfter": 60, // seconds
			  // agreed with the customer
			  "maxHits": 5
			}
		`;
		gives(setValue(policy, [], { status: 429, retryAfter: 120, maxHits: 5 }), policy.replace('60', '120'));
		gives(setValue(policy, [], { status: 429, burst: 2, maxHits: 5 }), lines`
			{
			  // why 429 and not 403: it is temporary
			  "status": 429,
			  "burst": 2,
			  // agreed with the customer
			  "maxHits": 5
			}
		`, [{ path: ['retryAfter'], text: '// seconds' }]); // it may have been renamed to "burst"
	});

	test('7. a key written twice is refused, not chosen', () => {
		const twice = '{ "a": 1, "b": { "c": 1, "c": 2 }, "a": 3 }';
		const message = /The key "[ac]" is written 2 times in the same object/;
		assert.throws(() => setValue(twice, ['a'], 5), message);
		assert.throws(() => removeValue(twice, ['b', 'c']), message);
		assert.throws(() => renameKey(twice, ['a'], 'z'), message);
		assert.throws(() => insertValue(twice, ['z'], 5, { after: 'a' }), message);
		assert.throws(() => setValue(twice, ['b'], { c: 5 }), message);
		gives(setValue(twice, ['b', 'd'], 5), '{ "a": 1, "b": { "c": 1, "c": 2, "d": 5 }, "a": 3 }'); // the others do not matter
	});

	test('8. the new text is read again: if it does not say what was asked, nobody gets it', () => {
		const wrong = (after: string) => () => edited({}, '{ "a": 1 }', () => after, () => ({ a: 2 }));
		assert.strictEqual(wrong('{ "a": 2 }')().text, '{ "a": 2 }');
		assert.throws(wrong('{ "a": 3 }'), /This is a bug of ital8jsonc/);
		assert.throws(wrong('{ "a": 2, "b": 1 }'), /This is a bug of ital8jsonc/);
		assert.throws(wrong('{ "a": 2 '), /This is a bug of ital8jsonc/);
	});

	test('9. line breaks, indentation and last comma are those of the text', () => {
		gives(setValue('{\r\n\t"a": {}, // x\r\n\t"b": 2\r\n}\r\n', ['a', 'n'], [1]), '{\r\n\t"a": {\r\n\t\t"n": [\r\n\t\t\t1\r\n\t\t]\r\n\t}, // x\r\n\t"b": 2\r\n}\r\n');
		gives(setValue('{\n    "a": 1,\n}', ['b'], { c: 2 }), '{\n    "a": 1,\n    "b": {\n        "c": 2,\n    },\n}');
		gives(setValue('{\n    "a": 1\n}', ['b'], 2), '{\n    "a": 1,\n    "b": 2\n}');
		gives(removeValue('{\n  "a": 1,\n  "b": 2,\n}', ['b']), '{\n  "a": 1,\n}');
		gives(removeValue('{\n  "a": 1,\n  "b": 2\n}', ['b']), '{\n  "a": 1\n}');
	});

	test('9. compact JSON stays compact, and what is on one line stays on one line', () => {
		gives(setValue('{"a":1,"b":[1,2]}', ['c'], { x: [1, {}] }), '{"a":1,"b":[1,2],"c":{"x":[1,{}]}}');
		gives(setValue('{ "a": [0] }', ['a'], [0, 1]), '{ "a": [0, 1] }');
		gives(removeValue('{ "a": 1, "b": 2, "c": 3 }', ['a']), '{ "b": 2, "c": 3 }');
		gives(removeValue('{ "a": 1, "b": 2, "c": 3 }', ['b']), '{ "a": 1, "c": 3 }');
		gives(removeValue('{ "a": 1, "b": 2, "c": 3 }', ['c']), '{ "a": 1, "b": 2 }');
		gives(removeValue('{ "a": 1 }', ['a']), '{}');
		gives(removeValue('{"a": 1,}', ['a']), '{}');
	});

	test('9. the spaces inside brackets, around colons and after commas are those of the text', () => {
		gives(setValue('{"a": 1}', ['b'], { x: [1, 2] }), '{"a": 1, "b": {"x": [1, 2]}}');
		gives(setValue('{ "a":1 }', ['a'], { x: 1 }), '{ "a":{ "x":1 } }');
		gives(setValue('{ "a": [1,2] }', ['a', 2], 3), '{ "a": [1,2,3] }');
		gives(setValue('{ "a": [1,  2] }', ['a', 2], 3), '{ "a": [1,  2,  3] }');
		gives(setValue('{\n  "a" : 1\n}', ['b'], 2), '{\n  "a" : 1,\n  "b" : 2\n}');
		gives(setValue('{\n  "a":\t1\n}', ['b'], 2), '{\n  "a":\t1,\n  "b": 2\n}');
		gives(setValue('{ "l": [ 1 ], "o": {"a": 1} }', ['o', 'b'], { c: 1 }), '{ "l": [ 1 ], "o": {"a": 1, "b": { "c": 1 }} }');
		gives(setValue('{\n  "l": [ 1 ],\n  "o": {"a": 1}\n}', ['p'], { c: 1 }), '{\n  "l": [ 1 ],\n  "o": {"a": 1},\n  "p": {"c": 1}\n}');
		// a comment or a line break next to the colon is not an example of anything
		gives(setValue('{"a" /* k */: 1,"b":2}', ['c'], 3), '{"a" /* k */: 1,"b":2,"c":3}');
		gives(setValue('{"a":\n1,"b":2}', ['c'], 3), '{"a":\n1,"b":2,"c":3}');
		// written in two ways: the first one
		gives(setValue('{ "a":1, "b" : 2 }', ['c'], 3), '{ "a":1, "b" : 2, "c":3 }');
	});

	test('9. an object that starts on the line of its bracket is not an example for the last comma', () => {
		gives(setValue('[{\n  "a": {},\n  "b": 1,\n}]', [0, 'a', 'n'], 1), '[{\n  "a": {\n    "n": 1,\n  },\n  "b": 1,\n}]');
		gives(setValue('{ "x": [1,], "y": {\n  "a": {}\n} }', ['y', 'a', 'n'], 1), '{ "x": [1,], "y": {\n  "a": {\n    "n": 1\n  }\n} }');
	});

	test('9. without an indentation to learn from, two spaces', () => {
		gives(setValue('{\n"a": {}\n}', ['a', 'n'], 1), '{\n"a": {\n  "n": 1\n}\n}');
		gives(setValue('  {\n"a": {}\n  }', ['a', 'n'], 1), '  {\n"a": {\n  "n": 1\n}\n  }');
		gives(setValue('  {\n\t"a": {}\n  }', ['a', 'n'], 1), '  {\n\t"a": {\n\t  "n": 1\n\t}\n  }');
	});

	test('9. keys have quotes if the others have them', () => {
		gives(setValue('{\n  port: 1\n}', ['host'], { name: 'x', 'a-b': 1 }), '{\n  port: 1,\n  host: {\n    name: "x",\n    "a-b": 1\n  }\n}');
		gives(renameKey('{ port: 1 }', ['port'], 'listen'), '{ listen: 1 }');
		gives(renameKey('{ port: 1 }', ['port'], 'listen-on'), '{ "listen-on": 1 }');
		gives(renameKey('{ "port": 1 }', ['port'], 'listen'), '{ "listen": 1 }');
	});
});

suite('setValue', () => {

	test('writes again only the value', () => {
		const text = '{ "a" : /* x */ 1.0 , "b":[ 1,2 ] /* y */ }';
		gives(setValue(text, ['a'], 2), '{ "a" : /* x */ 2 , "b":[ 1,2 ] /* y */ }');
		gives(setValue(text, ['b', 1], 'z'), '{ "a" : /* x */ 1.0 , "b":[ 1,"z" ] /* y */ }');
	});

	test('gives back the same text when the value is already that one', () => {
		const text = '\ufeff{ "a" : 1.0, "b": { "c": 1, "d": 2 } }';
		changesNothing(setValue(text, ['a'], 1), text);
		changesNothing(setValue(text, ['b'], { d: 2, c: 1 }), text);
		changesNothing(setValue(text, [], { b: { c: 1, d: 2 }, a: 1 }), text);
	});

	test('creates what is missing on the way', () => {
		gives(setValue('{}', ['a', 'b', 0, 'c'], 1), '{\n  "a": {\n    "b": [\n      {\n        "c": 1\n      }\n    ]\n  }\n}');
		gives(setValue('{ "a": {} }', ['a', 'b'], 1), '{ "a": { "b": 1 } }');
		gives(setValue('[1]', [1], 2), '[1, 2]');
	});

	test('puts a new key where it is told', () => {
		const text = '{\n  "a": 1, // one\n  "b": 2\n}';
		gives(setValue(text, ['z'], 0, { after: 'a' }), '{\n  "a": 1, // one\n  "z": 0,\n  "b": 2\n}');
		gives(setValue(text, ['z'], 0, { before: 'a' }), '{\n  "z": 0,\n  "a": 1, // one\n  "b": 2\n}');
		gives(setValue(text, ['b'], 0, { before: 'a' }), '{\n  "a": 1, // one\n  "b": 0\n}'); // it exists: it does not move
	});

	test('the byte order mark stays', () => {
		gives(setValue('\ufeff{ "a": 1 }', ['a'], 2), '\ufeff{ "a": 2 }');
	});

	test('a document that is a single value', () => {
		gives(setValue('// x\n1 // y', [], [2]), '// x\n[\n  2\n] // y');
	});

	test('refuses what it cannot do', () => {
		assert.throws(() => setValue('{ "a": 1 }', ['a', 'b'], 2), /\["a"\] is not an object: it cannot contain "b"/);
		assert.throws(() => setValue('{ "a": 1 }', [0], 2), /The root is not an array: it cannot contain 0/);
		assert.throws(() => setValue('[1]', [2], 2), /The root has 1 elements: the next one is 1, not 2/);
		assert.throws(() => setValue('{}', ['a', 1], 2), /\["a"\] does not exist: the first element of a new array is 0, not 1/);
		assert.throws(() => setValue('{ "a": 1 }', ['z'], 2, { after: 'x' }), /\["x"\] does not exist: nothing can be put next to it/);
		assert.throws(() => setValue('{ "a": 1 }', ['z'], 2, { after: 'a', before: 'a' } as any), /only one of/);
		const paths: any[] = ['a', [-1], [1.5], [null], [['a']], undefined];
		for (const path of paths) {
			const error = { name: 'TypeError', message: /^A path is an array of keys/ };
			assert.throws(() => setValue('{}', path, 1), error);
			assert.throws(() => removeValue('{}', path), error);
			assert.throws(() => renameKey('{}', path, 'b'), error);
			if (JSON.stringify(path) !== '[-1]') { // insertValue knows what it means
				assert.throws(() => insertValue('{}', path, 1), error);
			}
		}
	});

	test('refuses a broken text, and says where', () => {
		assert.throws(() => setValue('{\n  "a": tru\n}', ['b'], 1), { name: 'SyntaxError', message: 'Value expected at line 2, column 8' });
	});

	test('refuses values that JSON would silently change', () => {
		const itself: any = {};
		itself.itself = [itself];
		const cases: [unknown, string][] = [[NaN, 'NaN'], [-Infinity, '-Infinity'], [undefined, 'undefined'], [[undefined], 'undefined'],
			[() => 1, 'function'], [new Map([[1, 2]]), 'Map'], [{ a: [BigInt(1)] }, 'bigint'], [Symbol('x'), 'symbol']];
		for (const [value, name] of cases) {
			assert.throws(() => setValue('{}', ['a'], value), { name: 'TypeError', message: `JSON cannot write this value: ${name}` });
		}
		assert.throws(() => setValue('{}', ['a'], itself), /contains itself/);
		const shared = { x: 1 };
		gives(setValue('{"b":0}', ['a'], [shared, shared]), '{"b":0,"a":[{"x":1},{"x":1}]}');
		gives(setValue('{"b":0}', ['a'], { d: new Date(0), u: undefined, z: -0 }), '{"b":0,"a":{"d":"1970-01-01T00:00:00.000Z","z":0}}');
	});
});

suite('insertValue', () => {

	test('never changes what is already there', () => {
		assert.throws(() => insertValue('{ "a": 1 }', ['a'], 2), /\["a"\] already exists/);
		gives(insertValue('["b"]', [0], 'a'), '["a", "b"]');
	});

	test('does not create the object it goes into', () => {
		assert.throws(() => insertValue('{}', ['a', 'b'], 1), /\["a"\] does not exist: nothing can be inserted in it/);
	});

	test('refuses a position that makes no sense', () => {
		assert.throws(() => insertValue('[1]', [3], 1), RangeError);
		assert.throws(() => insertValue('[1]', [-2], 1), TypeError);
		assert.throws(() => insertValue('[1]', [0], 1, { after: 'a' }), /in an array the index says the position/);
		assert.throws(() => insertValue('{}', [-1], 1), /The root is not an array/);
		assert.throws(() => insertValue('{}', [], 1), /The path is empty/);
	});
});

suite('removeValue', () => {

	test('changes nothing if there is nothing to remove', () => {
		const text = '{ "a": { "b": [1] } } // x';
		for (const path of [['z'], ['a', 'z'], ['a', 'b', 1], ['a', 'b', 0, 'z'], ['constructor'], ['a', 'toString'], [0]]) {
			changesNothing(removeValue(text, path), text);
		}
		assert.throws(() => removeValue(text, []), /The path is empty/);
	});

	test('is not confused by strings and comments', () => {
		const text = lines`
			{
			  // "a": { "fake": 1 },
			  "s": "\"a\": }, // {",
			  "a": { "x": "}" }, // gone
			  "b": { "x": "{" }  // stays
			}
		`;
		gives(removeValue(text, ['a']), text.replace('  "a": { "x": "}" }, // gone\n', ''));
	});

	test('an empty line on one side stays one', () => {
		gives(removeValue('{\n  "a": 1,\n\n  "b": 2,\n\n  "c": 3\n}', ['b']), '{\n  "a": 1,\n\n  "c": 3\n}');
		gives(removeValue('{\n  "a": 1,\n\n  "b": 2\n}', ['b']), '{\n  "a": 1\n}');
		gives(removeValue('{\n  "a": 1,\n\n  "b": 2\n}', ['a']), '{\n  "b": 2\n}');
	});
});

suite('renameKey', () => {

	test('the key stays in its place, with everything around it', () => {
		const text = lines`
			{
			  // "/old/**": commented out
			  "one": { "/old/**": 1 }, // "/old/**"
			  // about the rule
			  "/old/**" : /* x */ { "k" : 1 }, // beside
			  "last": "/old/**"
			}
		`;
		gives(renameKey(text, ['/old/**'], '{{admin}}/**'), text.replace('  "/old/**" :', '  "{{admin}}/**" :'));
		gives(renameKey(text, ['one', '/old/**'], 'new'), text.replace('{ "/old/**": 1 }', '{ "new": 1 }'));
	});

	test('refuses a name that is taken', () => {
		assert.throws(() => renameKey('{ "a": 1, "b": 2 }', ['a'], 'b'), /\["b"\] already exists/);
	});

	test('changes nothing if the key does not exist, or already has that name', () => {
		const text = '{ "a": 1 }';
		changesNothing(renameKey(text, ['z'], 'b'), text);
		changesNothing(renameKey(text, ['a'], 'a'), text);
		changesNothing(renameKey(text, ['constructor'], 'b'), text);
	});

	test('only keys have a name', () => {
		assert.throws(() => renameKey('[1]', [0], 'a'), TypeError);
		assert.throws(() => renameKey('{ "a": 1 }', ['a'], 5 as any), TypeError);
	});
});

suite('texts and values of any kind', () => {

	const random = new Random(11);
	const ALPHABET = ['a', 'Z', '0', ' ', '"', '\\', '/', '*', '\'', '{', '}', '[', ']', ',', ':', '#', '\n', '\r', '\t', '\b', '\0', '\u001f', '\u007f', '\u00a0', 'è', '漢', '\u200b', '\u2028', '\u2029', '\uFEFF', '😀', '\ud83d', '\ude00', '//', '/*', '*/', '\\u0041', '__proto__'];
	const word = () => random.list(8, () => random.pick(ALPHABET)).join('');

	test('any string is a good key and a good value', () => {
		for (let i = 0; i < rounds(3000); i++) {
			const [key, value, other] = [word(), word(), word()];
			const text = '{\n  "first": 1 // mine\n}';
			const added = setValue(text, [key], value).text;
			assert.strictEqual(Object.getOwnPropertyDescriptor(parse(added), key)?.value, value, added);
			assert.strictEqual(JSON.parse(added.replace(' // mine', ''))[key === '__proto__' ? 'first' : key], key === '__proto__' ? 1 : value);
			if (key !== 'first' && other !== 'first' && other !== key) {
				const renamed = renameKey(added, [key], other).text;
				assert.strictEqual(renameKey(renamed, [other], key).text, added);
				assert.strictEqual(removeValue(renamed, [other]).text, text);
			}
		}
	});

	test('any comment stays as it is, to the last character', () => {
		for (let i = 0; i < rounds(3000); i++) {
			const line = `//${word().replace(/[\n\r]/g, '')}`;
			const block = `/*${(word() + '\n' + word()).replace(/\*+\//g, '')} */`;
			const beside = random.pick([line, block]);
			const text = `{\n  ${line}\n  ${block}\n  "a": 1, ${beside}\n  "b": 2\n}`;
			const after = setValue(removeValue(insertValue(text, ['c'], 3).text, ['b']).text, ['a'], word()).text;
			assert.ok(after.startsWith(`{\n  ${line}\n  ${block}\n  "a": "`) && after.endsWith(`, ${beside}\n  "c": 3\n}`), `${text}\n=>\n${after}`);
		}
	});

	test('numbers are written as JSON writes them, and the others are not touched', () => {
		const text = '{ "a": 1.0, "b": 1E5, "c": -0, "d": 123456789012345678901234567890 }';
		gives(setValue(text, ['e'], [1e21, 1e-7, 0.1, -0, Number.MAX_VALUE, Number.MIN_VALUE]),
			text.replace(' }', ', "e": [1e+21, 1e-7, 0.1, 0, 1.7976931348623157e+308, 5e-324] }'));
		changesNothing(setValue(text, ['b'], 100000), text);
	});

	test('keys that JavaScript puts in another order stay where they are written', () => {
		const text = '{\n  "b": 1,\n  "2": 2, // two\n  "a": 3,\n  "1": 4 // one\n}';
		gives(setValue(text, [], { ...parse(text), a: 5 }), text.replace('3', '5'));
		gives(removeValue(text, ['2']), text.replace('  "2": 2, // two\n', ''));
	});

	test('deep texts: hundreds of levels are fine, too many are an error and not a wrong answer', () => {
		const deep = (levels: number) => '['.repeat(levels) + ']'.repeat(levels);
		const path = Array.from({ length: 501 }, () => 0);
		assert.strictEqual(insertValue(deep(501), path, 1).text, '['.repeat(501) + '1' + ']'.repeat(501));
		assert.throws(() => parse(deep(100_000)), { name: 'SyntaxError', code: 'TooDeep' });
	});

	test('long texts do not take long, however they are laid out', () => {
		const many = (count: number, item: (i: number) => string, separator: string) => Array.from({ length: count }, (_, i) => item(i)).join(separator);
		const cases: [string, () => EditedText][] = [
			['20000 keys on one line', () => setValue(`{${many(20_000, i => `"k${i}":1`, ',')}}`, ['z'], 1)],
			['20000 elements on one line', () => insertValue(`[${many(20_000, String, ', ')}]`, [10_000], 1)],
			['20000 lines', () => removeValue(`{\n${many(20_000, i => `  "k${i}": 1 /* ${i} */`, ',\n')}\n}`, ['k10000'])],
			['20000 comments above a key', () => removeValue(`{\n${'// x\n'.repeat(20_000)}"a": 1}`, ['a'])],
			['20000 comments beside a value', () => removeValue(`{"a": 1 ${'/* x */'.repeat(20_000)}}`, ['a'])],
			['200000 empty lines', () => removeValue(`{"a": 1,${'\n'.repeat(200_000)}"b": 2}`, ['a'])],
			['a string of a million characters', () => setValue(`{"a": "${'x'.repeat(1_000_000)}"}`, ['b'], 1)],
			['2000 new keys', () => setValue('{\n  "a": 1\n}', [], Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`k${i}`, i])))]
		];
		for (const [name, run] of cases) {
			const started = Date.now();
			assert.strictEqual(run().changed, true);
			assert.ok(Date.now() - started < 3000, `${name}: ${Date.now() - started} ms`);
		}
	});
});

suite('found by the random tests', () => {

	// Each of these was wrong once. The random tests found them; here they have a name.

	test('a new name takes no quotes if the old one had them only out of need', () => {
		gives(renameKey('{\n  port: 1,\n  "a-b": 2\n}', ['a-b'], 'host'), '{\n  port: 1,\n  host: 2\n}');
		gives(renameKey('{\n  "a-b": 2,\n  port: 1\n}', ['a-b'], 'host'), '{\n  host: 2,\n  port: 1\n}'); // it was the first: it is not an example
		gives(setValue('{\n  "a-b": 2,\n  port: 1\n}', ['host'], 3), '{\n  "a-b": 2,\n  port: 1,\n  host: 3\n}');
	});

	test('if something new appears, the comment of what disappears is declared', () => {
		// "a" may have been removed, or may have become "x": nobody can tell
		gives(setValue('[\n  "a", // A\n  "b",\n  "c" // C\n]', [], ['b', 'x']), '[\n  "b",\n  "x" // C\n]', [{ path: [0], text: '// A' }]);
		gives(setValue('[\n  "a", // A\n  "b"\n]', [], ['b']), '[\n  "b"\n]');
	});

	test('a comment is never both declared and still there', () => {
		const text = '[\n  1,\n  2 // two\n  , 3 // three\n]'; // the comma is on another line
		const { text: after, droppedComments } = setValue(text, [], [1, 9]);
		assert.deepStrictEqual([/two|three/.test(after), droppedComments], [false, [{ path: [1], text: '// two' }, { path: [2], text: '// three' }]]);
	});
});

suite('keys that need care', () => {

	const names = ['regex:^/user/\\d+$', '"', '\'', '\\', '\n', '', '/perché/**', '__proto__', 'constructor', 'a: 1, b', '// x', '0'];

	for (const name of names) {
		test(JSON.stringify(name), () => {
			const text = '{\n  "first": 1 // mine\n}';
			const added = setValue(text, [name], { x: 1 }).text;
			assert.deepStrictEqual(Object.getOwnPropertyDescriptor(parse(added), name)?.value, { x: 1 });
			const changed = setValue(added, [name, 'x'], 2).text;
			const renamed = renameKey(changed, [name], 'second').text;
			assert.strictEqual(renamed, '{\n  "first": 1, // mine\n  "second": {\n    "x": 2\n  }\n}');
			assert.strictEqual(renameKey(renamed, ['second'], name).text, changed);
			assert.strictEqual(removeValue(changed, [name]).text, text);
		});
	}

	test('the same key, written with an escape', () => {
		gives(setValue('{ "\\u0061": 1 }', ['a'], 2), '{ "\\u0061": 2 }');
	});
});

suite('found by breaking the code on purpose', () => {

	test('what is missing is created, with objects and arrays', () => {
		assert.strictEqual(setValue('{ "z": 1 }', ['a', 0], 1).text, '{ "z": 1, "a": [1] }');
		assert.strictEqual(setValue('{ "z": 1 }', ['a', 0, 'b', 'c'], 1).text, '{ "z": 1, "a": [{ "b": { "c": 1 } }] }');
		assert.strictEqual(setValue('[[1]]', [1, 'b', 0], 2).text, '[[1], { "b": [2] }]');
	});

	test('a value at the very start of its line', () => {
		assert.strictEqual(setValue('{\n    "a":\n{}\n}', ['a', 'b'], 1).text, '{\n    "a":\n{\n    "b": 1\n}\n}');
		assert.strictEqual(setValue('{\n    "a":\n[\n1\n]\n}', ['a'], { b: 1 }).text, '{\n    "a":\n{\n    "b": 1\n}\n}');
	});

	test('only insertValue is told about -1', () => {
		const hint = /only insertValue takes -1/;
		assert.throws(() => setValue('[1]', [-1], 1), hint);
		assert.throws(() => removeValue('[1]', [-1]), hint);
		assert.throws(() => setValue('[1]', [1.5], 1), (error: Error) => !hint.test(error.message));
	});

	test('the elements in any other order: the text is the same, with its lines in that order', () => {
		for (let seed = 1; seed <= rounds(1500); seed++) {
			const random = new Random(seed * 1299673);
			const commaFirst = random.once(2);
			const trailingComma = !commaFirst && random.once(2);
			const elements = Array.from({ length: 2 + random.below(5) }, (_, i) => ({
				value: random.pick([`${i}`, `"${i}"`, `{ "id": ${i} }`, `[\n      ${i}\n    ]`]),
				above: random.once(3) ? [`// above ${i}`] : [],
				before: random.pick(['', '', `/* before ${i} */ `, `/* before\n ${i} */ `]),
				beside: random.once(3) ? ` // beside ${i}` : ''
			}));
			const write = (list: typeof elements) => `[\n${list.map(({ value, above, before, beside }, i) =>
				[...above.map(line => `    ${line}\n`), commaFirst && i > 0 ? '  , ' : '    ', before, value, commaFirst || (i === list.length - 1 && !trailingComma) ? '' : ',', beside].join('')
			).join('\n')}\n]`;
			const next = random.once(4) ? [...elements].reverse() : [...elements].sort(() => random.below(3) - 1);
			if (write(next) !== write(elements)) {
				gives(setValue(write(elements), [], next.map(({ value }) => JSON.parse(value))), write(next));
			}
		}
	});

	test('the comma after the last one stays, wherever it is', () => {
		const alone = '[\n  1, // one\n  2 // two\n  // tail\n  ,\n]';
		gives(removeValue(alone, [1]), '[\n  1, // one\n  // tail\n  \n]');
		gives(insertValue(alone, [-1], 3), '[\n  1, // one\n  2, // two\n  3,\n  // tail\n  \n]');
		gives(removeValue('[\n  1 // one\n  , 2,\n]', [1]), '[\n  1, // one\n]');
		gives(removeValue('[\n  1\n  , 2,\n]', [1]), '[\n  1,\n]');
		gives(removeValue('[1 /* one */\n, 2,]', [1]), '[1 /* one */,]');
		gives(removeValue('[\n  1 /* one */\n  , 2,\n]', [1]), '[\n  1, /* one */\n]');
	});

	test('commas in the most unlikely places', () => {
		gives(removeValue('[1 /* one */\n, 2, 3]', [1]), '[1, /* one */\n3]');
		gives(insertValue('[1\n  , 2, 3]', [-1], 4), '[1\n  , 2, 3, 4]');
		gives(insertValue('[\n    1\n,   2\n]', [-1], 3), '[\n    1\n,   2\n,   3\n]');
		gives(insertValue('[\n  1\n  ,2\n]', [-1], 3), '[\n  1\n  ,2\n  ,3\n]');
		gives(insertValue('[\n  1\n  , /* two */ 2\n]', [-1], 3), '[\n  1\n  , /* two */ 2\n  , 3\n]');
		gives(removeValue('[\n    1\n  , // a\n\n    // b\n\n    2\n]', [0]), '[\n    // a\n    // b\n    2\n]');
		gives(removeValue('[\n    1\n  , /* a */ /* b */ 2\n]', [0]), '[\n    /* a */ /* b */ 2\n]');
	});

	test('the part in common is the longest', () => {
		for (let seed = 1; seed <= rounds(2000); seed++) {
			const random = new Random(seed * 1299647);
			const [old, value] = [0, 1].map(() => Array.from({ length: random.below(8) }, () => random.pick(['a', 'b', 'c'])));
			const common = commonPart(old, value);
			common.forEach(([i, j], n) => assert.ok(old[i] === value[j] && (n === 0 || (i > common[n - 1][0] && j > common[n - 1][1]))));
			let longest = 0;
			for (let mask = 0; mask < 1 << old.length; mask++) { // all the ways to leave something out
				const some = old.filter((_, i) => mask & 1 << i);
				let next = 0;
				value.forEach(item => { next += item === some[next] ? 1 : 0; });
				longest = next === some.length ? Math.max(longest, some.length) : longest;
			}
			assert.strictEqual(common.length, longest, `${old} ${value}`);
		}
	});

	test('new values are in line with those that are there, whatever the rest of the text does', () => {
		gives(setValue('{\n  "a": {\n        "x": 1\n  }\n}', ['a', 'y'], 2), '{\n  "a": {\n        "x": 1,\n        "y": 2\n  }\n}');
		gives(insertValue('{\n  "a": [\n        1\n  ]\n}', ['a', 0], 0), '{\n  "a": [\n        0,\n        1\n  ]\n}');
		gives(setValue('{\n  "a": { "x": 1, // x\n        "z": 3\n  }\n}', ['a', 'y'], 2, { after: 'x' }), '{\n  "a": { "x": 1, // x\n        "y": 2,\n        "z": 3\n  }\n}');
		// a comment on several lines, before the value: what is inside of it is not where the line starts
		gives(setValue('{\n    /* a\nb */ "o": {\n        "x": 1\n    }\n}', ['o', 'y'], [1]), '{\n    /* a\nb */ "o": {\n        "x": 1,\n        "y": [\n            1\n        ]\n    }\n}');
		gives(setValue('{\n    "z": 0,\n    /* a\nb */ "o": [\n    ]\n}', ['o', 0], 1), '{\n    "z": 0,\n    /* a\nb */ "o": [\n        1\n    ]\n}');
		gives(insertValue('[\n    /* a\nb */ 1,\n    2\n]', [1], 3), '[\n    /* a\nb */ 1,\n    3,\n    2\n]');
		gives(insertValue('{\n  "a": [\n        1\n      , 2\n  ]\n}', ['a', 1], 0), '{\n  "a": [\n        1\n      , 0\n      , 2\n  ]\n}');
	});

	test('what is new goes in the place of what goes away', () => {
		const text = '[\n  1,\n\n  // section\n\n  2,\n\n  // another\n\n  3\n\n  // end\n]';
		gives(setValue(text, [], [9, 3]), '[\n  // section\n\n  9,\n\n  // another\n\n  3\n\n  // end\n]');
		gives(setValue(text, [], [7, 8]), '[\n  // section\n\n  // another\n\n  7,\n  8\n\n  // end\n]');
		const object = '{\n  "host": "x",\n\n  // ---- Database ----\n\n  // which one\n  "dbname": "y",\n  "port": 1\n}';
		gives(setValue(object, [], { host: 'x', database: 'y', port: 1 }), object.replace('  // which one\n', '').replace('dbname', 'database'), [{ path: ['dbname'], text: '// which one' }]);
		gives(setValue(object, [], { host: 'x', database: 'y' }), object.replace('  // which one\n', '').replace('dbname', 'database').replace(',\n  "port": 1', ''), [{ path: ['dbname'], text: '// which one' }]);
		gives(setValue(object, [], { server: 'x', dbname: 'y', port: 1 }), object.replace('host', 'server'));
		gives(setValue(text, [], [1, 9]), '[\n  1,\n\n  // section\n\n  // another\n\n  9\n\n  // end\n]');
	});

	test('removing and adding, in any order, leaves the same comments of nobody', () => {
		const text = '{\n  // s0\n\n  "a": 1, // a\n\n  // s1\n\n  "b": 2, "c": 3,\n\n  // s2\n\n  "d": 4 // d\n\n  // s3\n}';
		for (let seed = 1; seed <= rounds(200); seed++) {
			const random = new Random(seed * 1299689);
			const [root, lines] = [readTree(text, EVERYTHING), new Lines(text)];
			const box = readBox(text, root, lines);
			const left = ['a', 'b', 'c', 'd'];
			let count = 0;
			for (const slot of [...box.slots].sort(() => random.below(3) - 1)) {
				const at = left.indexOf(slot.name!);
				removeSlot(box, slot);
				left.splice(at, 1);
				if (random.once(2)) {
					// next to one of those that are still there, if any
					const near = random.pick([undefined, ...box.slots.filter(({ name }) => left.includes(name!))]) || box.first;
					const side = random.pick(['before', 'after'] as const);
					const name = `new ${count++}`;
					addSlots(box, { slot: near, side }, [newItem(name, 0)], readStyle(text, root, lines));
					left.splice(near ? left.indexOf(near.name!) + (side === 'after' ? 1 : 0) : 0, 0, name);
				}
				const now = writeBox(box);
				assert.deepStrictEqual(Object.keys(parse(now)), left, now);
				assert.deepStrictEqual(now.match(/\/\/ s\d/g), ['// s0', '// s1', '// s2', '// s3'], now);
			}
		}
	});

	test('values that contain themselves, or that are only too deep', () => {
		const object: any = { a: 1 };
		object.b = object;
		const array: any[] = [1];
		array.push(array);
		const both: any = { list: [] };
		both.list.push(both);
		for (const value of [object, array, both, { x: array }]) {
			assert.throws(() => setValue('{}', ['a'], value), { code: 'InvalidValue', message: /contains itself/ });
		}
		const shared = { x: [1] };
		assert.strictEqual(setValue('{ "z": 1 }', ['a'], [shared, shared]).text, '{ "z": 1, "a": [{ "x": [1] }, { "x": [1] }] }'); // twice is fine
		let deep: any = 1;
		for (let i = 0; i < 100_000; i++) {
			deep = i % 2 ? [deep] : { a: deep };
		}
		assert.throws(() => setValue('{}', ['a'], deep), { code: 'InvalidValue', message: /more than 1000 levels/ });
		assert.ok(parse(`[[], {}, ${'['.repeat(999)}${']'.repeat(999)}]`)); // more than 1000 brackets, but not more than 1000 levels
	});

	test('a key written twice does not matter, if nobody changes it', () => {
		assert.strictEqual(setValue('{ "a": 1, "a": 2, "b": 1 }', [], { a: 2, b: 3 }).text, '{ "a": 1, "a": 2, "b": 3 }');
		assert.strictEqual(setValue('{ "a": 1, "a": 2 }', [], { a: 2, b: 3 }).text, '{ "a": 1, "a": 2, "b": 3 }');
		assert.throws(() => setValue('{ "a": 1, "a": 2, "b": 1 }', [], { b: 1 }), { code: 'DuplicateKey' });
	});
});
