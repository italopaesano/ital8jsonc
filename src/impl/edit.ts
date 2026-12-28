/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Edit, ParseError, Node, JSONPath, Segment, ModificationOptions } from '../main.js';
import { format, isEOL } from './format.js';
import { addTo, Item, Place, removeFrom } from './keep-comments.js';
import { parseTree, findNodeAtLocation } from './parser.js';

export function removeProperty(text: string, path: JSONPath, options: ModificationOptions): Edit[] {
	return setProperty(text, path, void 0, options);
}

export function setProperty(text: string, originalPath: JSONPath, value: any, options: ModificationOptions): Edit[] {
	const path = originalPath.slice();
	const errors: ParseError[] = [];
	const root = parseTree(text, errors, { allowTrailingComma: true });
	let parent: Node | undefined = void 0;

	let lastSegment: Segment | undefined = void 0;
	while (path.length > 0) {
		lastSegment = path.pop();
		parent = findNodeAtLocation(root, path);
		if (parent === void 0 && value !== void 0) {
			if (typeof lastSegment === 'string') {
				value = { [lastSegment]: value };
			} else {
				value = [value];
			}
		} else {
			break;
		}
	}

	if (root && parent && Array.isArray(parent.children) && isSound(parent, errors)) {
		const newText = changeChildren(text, root, parent, lastSegment!, value, options);
		if (newText !== undefined) {
			return withFormatting(text, difference(text, newText), options, true);
		}
	}
	// What follows is for values that are only replaced, and for texts that are broken right where the change goes.

	if (!parent) {
		// empty document
		if (value === void 0) { // delete
			return []; // property does not exist, nothing to do
		}
		return withFormatting(text, { offset: root ? root.offset : 0, length: root ? root.length : 0, content: JSON.stringify(value) }, options);
	} else if (parent.type === 'object' && typeof lastSegment === 'string' && Array.isArray(parent.children)) {
		const existing = findNodeAtLocation(parent, [lastSegment]);
		if (existing !== void 0) {
			if (value === void 0) { // delete
				if (!existing.parent) {
					throw new Error('Malformed AST');
				}
				const propertyIndex = parent.children.indexOf(existing.parent);
				let removeBegin: number;
				let removeEnd = existing.parent.offset + existing.parent.length;
				if (propertyIndex > 0) {
					// remove the comma of the previous node
					let previous = parent.children[propertyIndex - 1];
					removeBegin = previous.offset + previous.length;
				} else {
					removeBegin = parent.offset + 1;
					if (parent.children.length > 1) {
						// remove the comma of the next node
						let next = parent.children[1];
						removeEnd = next.offset;
					}
				}
				return withFormatting(text, { offset: removeBegin, length: removeEnd - removeBegin, content: '' }, options);
			} else {
				// set value of existing property
				return withFormatting(text, { offset: existing.offset, length: existing.length, content: JSON.stringify(value) }, options);
			}
		} else {
			if (value === void 0) { // delete
				return []; // property does not exist, nothing to do
			}
			const newProperty = `${JSON.stringify(lastSegment)}: ${JSON.stringify(value)}`;
			const index = options.getInsertionIndex ? options.getInsertionIndex(parent.children.map(p => p.children![0].value)) : parent.children.length;
			let edit: Edit;
			if (index > 0) {
				let previous = parent.children[index - 1];
				edit = { offset: previous.offset + previous.length, length: 0, content: ',' + newProperty };
			} else if (parent.children.length === 0) {
				edit = { offset: parent.offset + 1, length: 0, content: newProperty };
			} else {
				edit = { offset: parent.offset + 1, length: 0, content: newProperty + ',' };
			}
			return withFormatting(text, edit, options);
		}
	} else if (parent.type === 'array' && typeof lastSegment === 'number' && Array.isArray(parent.children)) {
		const insertIndex = lastSegment;
		if (insertIndex === -1) {
			// Insert
			const newProperty = `${JSON.stringify(value)}`;
			let edit: Edit;
			if (parent.children.length === 0) {
				edit = { offset: parent.offset + 1, length: 0, content: newProperty };
			} else {
				const previous = parent.children[parent.children.length - 1];
				edit = { offset: previous.offset + previous.length, length: 0, content: ',' + newProperty };
			}
			return withFormatting(text, edit, options);
		} else if (value === void 0 && insertIndex >= 0 && insertIndex < parent.children.length) {
			// Removal
			const removalIndex = lastSegment;
			const toRemove = parent.children[removalIndex];
			let edit: Edit;
			if (parent.children.length === 1) {
				// only item
				edit = { offset: parent.offset + 1, length: parent.length - 2, content: '' };
			} else if (parent.children.length - 1 === removalIndex) {
				// last item
				let previous = parent.children[removalIndex - 1];
				let offset = previous.offset + previous.length;
				let parentEndOffset = parent.offset + parent.length;
				edit = { offset, length: parentEndOffset - 1 - offset, content: '' };
			} else {
				edit = { offset: toRemove.offset, length: parent.children[removalIndex + 1].offset - toRemove.offset, content: '' };
			}
			return withFormatting(text, edit, options);
		} else if (value !== void 0) {
			let edit: Edit;
			const newProperty = `${JSON.stringify(value)}`;

			if (!options.isArrayInsertion && parent.children.length > lastSegment) {
				const toModify = parent.children[lastSegment];

				edit = { offset: toModify.offset, length: toModify.length, content: newProperty };
			} else if (parent.children.length === 0 || lastSegment === 0) {
				edit = { offset: parent.offset + 1, length: 0, content: parent.children.length === 0 ? newProperty : newProperty + ',' };
			} else {
				const index = lastSegment > parent.children.length ? parent.children.length : lastSegment;
				const previous = parent.children[index - 1];
				edit = { offset: previous.offset + previous.length, length: 0, content: ',' + newProperty };
			}

			return withFormatting(text, edit, options);
		} else {
			throw new Error(`Can not ${value === void 0 ? 'remove' : (options.isArrayInsertion ? 'insert' : 'modify')} Array index ${insertIndex} as length is not sufficient`);
		}
	} else {
		throw new Error(`Can not add ${typeof lastSegment === 'number' ? 'index' : 'property'} to parent of type ${parent.type}`);
	}
}

/**
 * Whether the text between the children is right. Inside of them there can be any error, but not at their very start:
 * a missing comma is reported there.
 */
function isSound(parent: Node, errors: ParseError[]): boolean {
	const isInside = (offset: number, node: Node) => offset > node.offset && offset < node.offset + node.length;
	return !errors.some(({ offset }) => offset >= parent.offset && offset <= parent.offset + parent.length
		&& !parent.children!.some(child => isInside(offset, child)));
}

/**
 * Adds or removes a property or an element, with the same rules about comments as `setValue` and `removeValue`.
 * Gives back `undefined` if there is nothing to add or remove.
 */
function changeChildren(text: string, root: Node, parent: Node, segment: Segment, value: any, options: ModificationOptions): string | undefined {
	const children = parent.children!;
	const count = children.length;
	if (parent.type === 'object' && typeof segment === 'string') {
		const existing = findNodeAtLocation(parent, [segment]);
		if (value === void 0) {
			return existing && existing.parent && removeFrom(text, parent, children.indexOf(existing.parent), true);
		}
		if (existing) {
			return undefined;
		}
		const index = options.getInsertionIndex ? options.getInsertionIndex(children.map(p => p.children![0].value)) : count;
		const place: Place = index > 0 ? { index: Math.min(index, count) - 1, side: 'after' } : { index: 0, side: 'before' };
		return addTo(text, root, parent, place, [unformatted(`${JSON.stringify(segment)}: ${JSON.stringify(value)}`)]);
	}
	if (parent.type === 'array' && typeof segment === 'number') {
		if (value === void 0) {
			return children[segment] && removeFrom(text, parent, segment, true);
		}
		if (segment >= 0 && segment < count && !options.isArrayInsertion) {
			return undefined;
		}
		const place: Place = segment >= 0 && segment < count ? { index: segment, side: 'before' } : { index: count - 1, side: 'after' };
		return addTo(text, root, parent, place, [unformatted(JSON.stringify(value))]);
	}
	return undefined;
}

function unformatted(content: string): Item {
	return { needsLines: false, print: () => ({ head: content, tail: '' }) };
}

/** The smallest edit that turns a text into another. */
function difference(text: string, newText: string): Edit {
	let start = 0;
	while (start < text.length && text[start] === newText[start]) {
		start++;
	}
	let end = 0;
	while (end < text.length - start && end < newText.length - start && text[text.length - 1 - end] === newText[newText.length - 1 - end]) {
		end++;
	}
	return { offset: start, length: text.length - start - end, content: newText.substring(start, newText.length - end) };
}

function withFormatting(text: string, edit: Edit, options: ModificationOptions, wholeLines = false): Edit[] {
	if (!options.formattingOptions) {
		return [edit];
	}
	// apply the edit
	let newText = applyEdit(text, edit);

	// format the new text
	let begin = edit.offset;
	let end = edit.offset + edit.content.length;
	if (wholeLines || edit.length === 0 || edit.content.length === 0) { // insert or remove
		while (begin > 0 && !isEOL(newText, begin - 1)) {
			begin--;
		}
		while (end < newText.length && !isEOL(newText, end)) {
			end++;
		}
	}

	const edits = format(newText, { offset: begin, length: end - begin }, { ...options.formattingOptions, keepLines: false });

	// apply the formatting edits and track the begin and end offsets of the changes
	for (let i = edits.length - 1; i >= 0; i--) {
		const edit = edits[i];
		newText = applyEdit(newText, edit);
		begin = Math.min(begin, edit.offset);
		end = Math.max(end, edit.offset + edit.length);
		end += edit.content.length - edit.length;
	}
	// create a single edit with all changes
	const editLength = text.length - (newText.length - end) - begin;
	return [{ offset: begin, length: editLength, content: newText.substring(begin, end) }];
}

export function applyEdit(text: string, edit: Edit): string {
	return text.substring(0, edit.offset) + edit.content + text.substring(edit.offset + edit.length);
}

export function isWS(text: string, offset: number) {
	return '\r\n \t'.indexOf(text.charAt(offset)) !== -1;
}
