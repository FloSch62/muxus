import { useEffect, useState } from 'react';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import type { SrInventoryNode } from '@muxus/shared';
import { srLanguageConnection } from '../../editor/sr-language/connection.js';
import { revealEditorLine } from './sr-edits.js';

/** The tree follows typing, a moment after it stops. */
const REFRESH_MS = 400;

const ATTRIBUTE_LABELS: ReadonlyArray<[string, string]> = [
  ['name', 'Name'],
  ['card-type', 'Type'],
  ['mda-type', 'Type'],
  ['xiom-type', 'Type'],
  ['flavour', 'Type'],
  ['description', 'Description'],
  ['address', 'Address'],
  ['far-end', 'Far end'],
  ['delivery-type', 'Delivery'],
  ['customer', 'Customer'],
  ['breakout', 'Breakout'],
  ['mode', 'Mode'],
  ['encap-type', 'Encapsulation'],
  ['mtu', 'MTU'],
  ['ip-prefix', 'Prefix'],
  ['block', 'Block'],
  ['algorithm', 'Algorithm'],
];

function tooltip(node: SrInventoryNode): string {
  const lines = [node.attrs?.title ?? node.label];
  for (const [key, label] of ATTRIBUTE_LABELS) {
    const value = node.attrs?.[key];
    if (value) lines.push(`${label}: ${value}`);
  }
  if (node.state) lines.push(`Admin state: ${node.state === 'up' ? 'enabled' : 'disabled'}`);
  return lines.join('\n');
}

function TreeNode({
  node,
  depth,
  path,
  collapsed,
  toggle,
  open,
}: {
  node: SrInventoryNode;
  depth: number;
  path: string;
  collapsed: ReadonlySet<string>;
  toggle: (path: string) => void;
  open: (line: number) => void;
}) {
  const children = node.children ?? [];
  const expanded = !collapsed.has(path);
  return (
    <li>
      <div className="muxus-sr-tree__row" style={{ paddingLeft: 6 + depth * 12 }}>
        <button
          type="button"
          className="muxus-sr-tree__twisty"
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.label}`}
          aria-expanded={children.length > 0 ? expanded : undefined}
          style={{ visibility: children.length > 0 ? 'visible' : 'hidden' }}
          onClick={() => toggle(path)}
        >
          {expanded ? '▾' : '▸'}
        </button>
        <button
          type="button"
          className="muxus-sr-tree__main"
          title={tooltip(node)}
          onClick={() => {
            if (node.line >= 0) open(node.line);
            else if (children.length > 0) toggle(path);
          }}
        >
          {node.state ? (
            <span className={`muxus-sr-tree__state is-${node.state}`} aria-label={node.state === 'up' ? 'enabled' : 'disabled'} />
          ) : null}
          <span className="muxus-sr-tree__label">{node.label}</span>
          {node.detail ? <span className="muxus-sr-tree__detail">{node.detail}</span> : null}
        </button>
      </div>
      {children.length > 0 && expanded ? (
        <ul>
          {children.map((child, index) => (
            <TreeNode
              key={`${child.label} ${index}`}
              node={child}
              depth={depth + 1}
              path={`${path}/${index}:${child.label}`}
              collapsed={collapsed}
              toggle={toggle}
              open={open}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * The SR Tree of an SR OS config: hardware, LAGs, routing instances,
 * services, each with its admin state. A click goes to where it is set.
 */
export function SrTreePanel({
  doc,
  editor,
  onClose,
}: {
  doc: string;
  editor: () => Monaco.editor.ICodeEditor | null;
  onClose: () => void;
}) {
  const [nodes, setNodes] = useState<SrInventoryNode[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    const load = () => {
      srLanguageConnection.call<SrInventoryNode[] | null>({ method: 'inventory', doc }).then(
        (result) => {
          if (!current) return;
          setNodes(Array.isArray(result) ? result : []);
          setProblem(null);
        },
        (failure: Error) => current && setProblem(failure.message),
      );
    };
    load();
    const model = editor()?.getModel();
    const subscription = model?.onDidChangeContent(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, REFRESH_MS);
    });
    return () => {
      current = false;
      window.clearTimeout(timer);
      subscription?.dispose();
    };
  }, [doc, editor]);

  const toggle = (path: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  const open = (line: number) => {
    const target = editor();
    if (target) revealEditorLine(target, line);
  };

  return (
    <aside className="muxus-sr-tree" aria-label="SR Tree">
      <header className="muxus-sr-tree__header">
        <span>SR Tree</span>
        <button type="button" className="muxus-monaco__status-button" title="Close the SR Tree" onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="muxus-sr-tree__body">
        {problem ? <p className="muxus-sr-tree__note">{problem}</p> : null}
        {nodes === null && !problem ? <p className="muxus-sr-tree__note">Reading the config…</p> : null}
        {nodes?.length === 0 ? <p className="muxus-sr-tree__note">Nothing configured yet.</p> : null}
        {nodes && nodes.length > 0 ? (
          <ul className="muxus-sr-tree__tree">
            {nodes.map((node, index) => (
              <TreeNode
                key={`${node.label} ${index}`}
                node={node}
                depth={0}
                path={`${index}:${node.label}`}
                collapsed={collapsed}
                toggle={toggle}
                open={open}
              />
            ))}
          </ul>
        ) : null}
      </div>
    </aside>
  );
}
