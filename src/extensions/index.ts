/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { ExtensionName } from '../index.js';
import { ParseOptions } from '../main.js';
import { trailingComma } from './trailingComma.js';
import { unquotedKeys } from './unquotedKeys.js';

// What a text can have, besides JSON with comments. There is a file for each extension, with its name.
//
// For now a file only turns on something that the parser already knows. The other half needs nothing: what is written
// follows what is in the text, and a text can have only what was accepted. See TODO.md for what these files could become.

export interface Extension {
	/** What the parser has to accept. */
	readonly syntax: Readonly<Pick<ParseOptions, 'allowTrailingComma' | 'allowUnquotedKeys'>>;
}

/** All of them. The list is written here, and not read from the folder: a name can never load anything else. */
export const extensions: { readonly [name in ExtensionName]: Extension } = { trailingComma, unquotedKeys };
