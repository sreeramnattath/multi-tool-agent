import { describe, it, expect } from 'vitest';
import { toolDefinitions } from '../src/tools/definitions.js';

describe('toolDefinitions', () => {
  it('exports exactly 4 tools', () => {
    expect(toolDefinitions).toHaveLength(4);
  });

  it('each tool has name, description, and input_schema', () => {
    for (const tool of toolDefinitions) {
      expect(tool).toHaveProperty('name');
      expect(tool).toHaveProperty('description');
      expect(tool).toHaveProperty('input_schema');
    }
  });

  it('tool names are the expected set', () => {
    const names = toolDefinitions.map((t) => t.name);
    expect(names).toContain('read_file');
    expect(names).toContain('write_file');
    expect(names).toContain('list_directory');
    expect(names).toContain('search_files');
  });

  it('write_file requires both path and content', () => {
    const write = toolDefinitions.find((t) => t.name === 'write_file')!;
    expect(write.input_schema.required).toContain('path');
    expect(write.input_schema.required).toContain('content');
  });

  it('search_files has optional namePattern and contentKeyword', () => {
    const search = toolDefinitions.find((t) => t.name === 'search_files')!;
    expect(search.input_schema.properties).toHaveProperty('namePattern');
    expect(search.input_schema.properties).toHaveProperty('contentKeyword');
    expect(search.input_schema.required).not.toContain('namePattern');
    expect(search.input_schema.required).not.toContain('contentKeyword');
  });

  it('list_directory description distinguishes it from search_files', () => {
    const list = toolDefinitions.find((t) => t.name === 'list_directory')!;
    const search = toolDefinitions.find((t) => t.name === 'search_files')!;
    expect(list.description.toLowerCase()).toContain('browse');
    expect(search.description.toLowerCase()).toContain('find');
  });
});
