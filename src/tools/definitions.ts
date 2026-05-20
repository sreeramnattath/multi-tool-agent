import type Anthropic from '@anthropic-ai/sdk';

export const toolDefinitions: Anthropic.Tool[] = [
  {
    name: 'read_file',
    description:
      'Reads the full UTF-8 content of a file at the given path. Use when you need to see what a file contains. ' +
      'Returns the text content as a string. Errors if the file does not exist, is a directory, or is not readable. ' +
      'Does not recurse or list. Do not use on directories — use list_directory for that.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to the file.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description:
      'Writes (or overwrites) a file at the given path with the provided string content. ' +
      'Creates the file if it does not exist. Creates missing parent directories automatically. ' +
      'Returns the number of bytes written. Higher risk than read operations — prefer read_file when you only need to inspect. ' +
      'Do not use this to list or search files.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to write to.' },
        content: { type: 'string', description: 'Full string content to write into the file.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'list_directory',
    description:
      'Lists the immediate entries of a directory: file names, entry types (file or directory), and sizes in bytes. ' +
      'Use when you want to browse or explore what exists in a folder — no filtering, no searching. ' +
      'Returns all entries. Does not recurse. ' +
      "Choose this when the user wants to see a folder's contents without a specific target. " +
      'If you need to find files matching a pattern or containing text, use search_files instead.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to the directory.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'search_files',
    description:
      'Searches within a directory (recursively) for files whose name matches a glob pattern or whose content contains a keyword. ' +
      'Returns matching file paths with a short context snippet for content matches. ' +
      'Use when you need to find something specific — a filename pattern, an extension, or a string inside files. ' +
      'More targeted than list_directory. Choose this when the user says "find", "search", or names a pattern like "*.env". ' +
      'If the user just wants to browse a folder without filtering, use list_directory instead.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Root directory to search from.' },
        namePattern: {
          type: 'string',
          description: 'Glob pattern to match file names, e.g. "*.env", "**/*.ts". Optional.',
        },
        contentKeyword: {
          type: 'string',
          description: 'Text string to search for inside file contents. Optional.',
        },
      },
      required: ['path'],
    },
  },
];
