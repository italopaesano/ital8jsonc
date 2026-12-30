/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { createJsonc } from '../impl/jsonc.js';

/** All that a text can have, besides JSON with comments. */
export const EVERYTHING = { allowTrailingComma: true, allowUnquotedKeys: true };

// The functions of the library, for a text that can have anything.
export const { parse, setValue, insertValue, removeValue, renameKey } = createJsonc(EVERYTHING);
