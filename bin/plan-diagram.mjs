// Service tokens have object identity, even when their debug names are equal.
// Keep those identities until every dependency has an edge. Both renderers use
// the same graph, including services provided by settings and UI declarations.
function graphOf(plan) {
  const ids = new Set();
  const services = new Map();
  const dependencies = [];
  const groups = [];
  function idFor(prefix, name) {
    const base = prefix + '_' + name.replace(/[^A-Za-z0-9_]/g, '_');
    let id = base;
    for (let i = 2; ids.has(id); i++) {
      id = `${base}_${i}`;
    }
    ids.add(id);
    return id;
  }
  for (const module of plan.modules) {
    const nodes = [];
    groups.push({ id: idFor('module', module.id), name: module.id, nodes });
    const add = (prefix, name, kind, inject) => {
      const id = idFor(prefix, name);
      nodes.push({ id, name, kind, prefix });
      for (const target of Object.values(inject ?? {})) {
        dependencies.push({ from: id, target, dashed: prefix !== 'svc' });
      }
      return id;
    };
    for (const [kind, entries] of [
      ['service', module.services],
      ['settings', module.settings],
      ['storage', module.storage],
      ['secret', module.secrets],
      ['status bar', module.statusBarItems],
      ['language status', module.languageStatusItems],
    ]) {
      for (const entry of entries ?? []) {
        const id = add('svc', entry.token.id, entry.lifetime ?? kind, entry.dependencies);
        services.set(entry.token, id);
      }
    }
    for (const [prefix, kind, entries] of [
      ['cmd', 'command', module.commands],
      ['cmd', 'editor command', module.textEditorCommands],
      ['hosted', 'hosted service', module.hostedServices],
      ['watch', 'watcher', module.fileWatchers],
      ['watch', 'editor watcher', module.editorWatchers],
      ['treeview', 'tree view', module.treeViews],
      ['webview', 'webview', module.webviewViews],
      ['restorer', 'panel restorer', module.webviewSerializers],
      ['raw', 'raw', module.rawRegistrations],
    ]) {
      for (const entry of entries ?? []) {
        const id = add(
          prefix,
          entry.contract?.descriptor.id ?? entry.id ?? entry.viewType,
          kind,
          entry.dependencies
        );
        // A view declared with a token is injected as a service is, so what
        // injects it points at the view.
        if (entry.token !== undefined) {
          services.set(entry.token, id);
        }
      }
    }
  }
  // Preflight has already resolved the graph. Any referenced token without a
  // module registration is supplied by the framework.
  const framework = { id: 'framework', name: 'framework services', nodes: [] };
  const edges = dependencies.map(({ from, target, dashed }) => {
    if (!services.has(target)) {
      const id = idFor('svc', target.id);
      services.set(target, id);
      framework.nodes.push({ id, name: target.id, prefix: 'svc' });
    }
    return { from, to: services.get(target), dashed };
  });
  if (framework.nodes.length) {
    groups.push(framework);
  }
  return { groups, edges };
}

function mermaidLabel(text) {
  return text.replace(/[#"<>&\r\n]/g, (c) => '#' + c.charCodeAt(0) + ';');
}

function dotDiagram({ groups, edges }) {
  const lines = ['digraph plan {', '  rankdir=LR;', '  node [shape=box, fontname="Helvetica"];'];
  for (const { id, name, nodes } of groups) {
    lines.push(`  subgraph "cluster_${id}" {`, `    label=${JSON.stringify(name)};`);
    for (const node of nodes) {
      const label = [node.kind, node.name].filter(Boolean).join('\n');
      const shape = node.prefix === 'svc' ? 'box' : 'ellipse';
      lines.push(`    "${node.id}" [shape=${shape}, label=${JSON.stringify(label)}];`);
    }
    lines.push('  }');
  }
  for (const { from, to, dashed } of edges) {
    lines.push(`  "${from}" -> "${to}"${dashed ? ' [style=dashed]' : ''};`);
  }
  lines.push('}');
  return lines.join('\n') + '\n';
}

function mermaidDiagram({ groups, edges }) {
  const lines = ['flowchart LR'];
  const shapes = { svc: ['[', ']'], cmd: ['([', '])'], hosted: ['[[', ']]'], watch: ['>', ']'] };
  for (const { id, name, nodes } of groups) {
    lines.push(`  subgraph ${id}["${mermaidLabel(name)}"]`);
    for (const node of nodes) {
      const label = [node.kind, node.name].filter(Boolean).map(mermaidLabel).join('<br/>');
      const [left, right] = shapes[node.prefix] ?? ['[/', '/]'];
      lines.push(`    ${node.id}${left}"${label}"${right}`);
    }
    lines.push('  end');
  }
  for (const { from, to, dashed } of edges) {
    lines.push(`  ${from} ${dashed ? '-.->' : '-->'} ${to}`);
  }
  return lines.join('\n') + '\n';
}

export function renderPlanDiagram(plan, format) {
  const graph = graphOf(plan);
  return format === 'dot' ? dotDiagram(graph) : mermaidDiagram(graph);
}
