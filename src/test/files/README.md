# Files for the tests

- `ital8cms/`: real configuration files, copied from the public repository of
  [ital8cms](https://github.com/italopaesano/ital8cms), by the same author. They are the default files of the project:
  they contain no data of any installation. Some have keys without quotes, and all have many comments (in Italian).
- `samples/`: written for the tests, each in a style that the others do not have.

They are used by `real-files.test.ts`, which does not know what they contain: any other file can be added here.
Git must not change their line breaks (see `.gitattributes`).
