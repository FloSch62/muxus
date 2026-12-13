import { describe, expect, it } from 'vitest';
import {
  GENERAL_TEXT_LANGUAGE_ID,
  languageForPath,
  srLanguageFromContent,
} from '../../../client/src/editor/language-detection.js';

describe('remote editor language detection', () => {
  it('recognizes common and compound source extensions', () => {
    expect(languageForPath('/srv/app/main.tsx')).toBe('typescript');
    expect(languageForPath('/srv/app/site.html.liquid')).toBe('liquid');
    expect(languageForPath('/infra/main.tf')).toBe('hcl');
    expect(languageForPath('/src/App.csproj')).toBe('xml');
    expect(languageForPath('/api/schema.graphql')).toBe('graphql');
    expect(languageForPath('/srv/app/pyproject.toml')).toBe('ini');
  });

  it('recognizes conventional extensionless configuration and script names', () => {
    expect(languageForPath('/srv/app/Dockerfile')).toBe('dockerfile');
    expect(languageForPath('/srv/app/Containerfile')).toBe('dockerfile');
    expect(languageForPath('/home/alice/.zshrc')).toBe('shell');
    expect(languageForPath('/srv/app/.env.production')).toBe('shell');
    expect(languageForPath('/etc/ssh/sshd_config')).toBe('ini');
    expect(languageForPath('/home/alice/.kube/config')).toBe('yaml');
    expect(languageForPath('/etc/kubernetes/admin.conf')).toBe('yaml');
    expect(languageForPath('/home/alice/.aws/credentials')).toBe('ini');
  });

  it('reads the name of a local Windows file after its last backslash', () => {
    expect(languageForPath('C:\\Users\\alice.smith\\app\\Dockerfile')).toBe('dockerfile');
    expect(languageForPath('C:\\Users\\alice.smith\\.kube\\config')).toBe('yaml');
    expect(languageForPath('C:\\Users\\alice.smith\\notes.d\\readme')).toBe(GENERAL_TEXT_LANGUAGE_ID);
    expect(languageForPath('C:\\Users\\alice.smith\\labs\\pe1', 'configure {\n    port 1/1/1 {\n    }\n}\n')).toBe('sros');
    expect(languageForPath('D:\\labs.v2\\leaf1', 'set / interface ethernet-1/1 admin-state enable\n')).toBe('srlinux');
  });

  it('uses a shebang or XML prologue when the filename is ambiguous', () => {
    expect(languageForPath('/usr/local/bin/deploy', '#!/usr/bin/env python3\nprint("ok")')).toBe('python');
    expect(languageForPath('/usr/local/bin/start', '#!/bin/zsh\nexec app')).toBe('shell');
    expect(languageForPath('/tmp/vector', '<?xml version="1.0"?>\n<svg />')).toBe('xml');
  });

  it('falls back to general highlighting for text and unsupported formats', () => {
    expect(languageForPath('/notes/readme.txt')).toBe(GENERAL_TEXT_LANGUAGE_ID);
    expect(languageForPath('/var/log/application.log')).toBe(GENERAL_TEXT_LANGUAGE_ID);
    expect(languageForPath('/etc/hosts', '127.0.0.1 localhost')).toBe(GENERAL_TEXT_LANGUAGE_ID);
  });

  it('recognizes Nokia SR OS and SR Linux configs by name or by their content', () => {
    expect(languageForPath('/labs/pe1.sros.cfg')).toBe('sros');
    expect(languageForPath('/labs/leaf1.srl.cfg')).toBe('srlinux');

    const savedSros = '# TiMOS-B-25.10.R1 both/x86_64 Nokia 7750 SR\n# Configuration format version 25.10 revision 0\n\nconfigure {\n    system {\n    }\n}\n';
    expect(languageForPath('/cf3/config.cfg', savedSros)).toBe('sros');
    expect(languageForPath('/labs/pe1/config', 'configure {\n    port 1/1/1 {\n    }\n}\n')).toBe('sros');
    expect(languageForPath('/labs/pe1.partial', '/configure router "Base" interface "system" admin-state enable\n')).toBe('sros');
    expect(languageForPath('/labs/pe1.txt', '# version=25.10.R1\nport 1/1/1 {\n}\n')).toBe('sros');
    expect(languageForPath('/labs/classic.cfg', 'exit all\nconfigure\n    system\n        name "pe1"\n    exit\nexit all\n')).toBe('sros');

    expect(languageForPath('/labs/leaf1.cfg', 'set / interface ethernet-1/1 admin-state enable\n')).toBe('srlinux');
    expect(languageForPath('/labs/leaf1.cli', '# version=26.3.1 platform=7220-IXR-D3L\nsystem {\n}\n')).toBe('srlinux');
    expect(languageForPath('/labs/leaf1.cfg', 'interface ethernet-1/1 {\n    admin-state enable\n}\n')).toBe('srlinux');
    expect(languageForPath('/labs/leaf1.cfg', 'network-instance default {\n    type default\n}\n')).toBe('srlinux');
  });

  it('leaves other config and text files alone', () => {
    expect(srLanguageFromContent('# version=2.1\n[server]\nport = 80\n')).toBeUndefined();
    expect(srLanguageFromContent('[main]\n# version=26.3.1 of the tool\n')).toBeUndefined();
    expect(srLanguageFromContent('To install, configure the build first:\n\n    ./configure --prefix=/usr\n')).toBeUndefined();
    expect(languageForPath('/etc/haproxy/haproxy.cfg', 'global\n    maxconn 4096\n')).toBe(GENERAL_TEXT_LANGUAGE_ID);
    expect(languageForPath('/notes/howto.txt', 'configure the router like this\n')).toBe(GENERAL_TEXT_LANGUAGE_ID);
    // A named format wins over the content.
    expect(languageForPath('/srv/app/settings.yaml', 'set / interface ethernet-1/1\n')).toBe('yaml');
  });
});
