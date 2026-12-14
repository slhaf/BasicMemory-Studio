import React, { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  autocompletion,
  pickedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import type { ThemeMode } from '../../store/workbench';

export interface CodeMirrorEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  onSave?: () => void;
  theme: ThemeMode;
  readOnly?: boolean;
  connectionId: string;
  project: string;
  className?: string;
  placeholderText?: string;
}

const lightThemeExtension = EditorView.theme({
  '&': {
    backgroundColor: 'var(--parchment-canvas)',
    color: 'var(--ink-primary)',
  },
  '.cm-content': {
    caretColor: 'var(--vermilion)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--vermilion)',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    {
      backgroundColor: 'var(--vermilion-soft)',
    },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: 'var(--parchment-elevated)',
    border: '1px solid var(--hairline-strong)',
    borderRadius: '6px',
    boxShadow: 'var(--shadow-popover)',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--parchment-active)',
    color: 'var(--ink-primary)',
  },
});

const darkThemeOverrides = EditorView.theme({
  '&': {
    backgroundColor: 'var(--parchment-canvas)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: 'var(--parchment-elevated)',
    border: '1px solid var(--hairline-strong)',
    borderRadius: '6px',
    boxShadow: 'var(--shadow-popover)',
    overflow: 'hidden',
  },
});

function buildApplyWikiLink(title: string) {
  return (
    view: EditorView,
    completion: Completion,
    from: number,
    to: number,
  ) => {
    const afterTwo = view.state.sliceDoc(to, to + 2);
    const afterOne = view.state.sliceDoc(to, to + 1);
    let replaceTo = to;
    if (afterTwo === ']]') {
      replaceTo = to + 2;
    } else if (afterOne === ']') {
      replaceTo = to + 1;
    }
    const insert = `${title}]]`;
    view.dispatch({
      changes: { from, to: replaceTo, insert },
      selection: { anchor: from + insert.length },
      annotations: pickedCompletion.of(completion),
    });
  };
}

export function CodeMirrorEditor({
  value,
  onChange,
  onSave,
  theme,
  readOnly = false,
  connectionId,
  project,
  className = '',
  placeholderText,
}: CodeMirrorEditorProps) {
  const { pick } = useI18n();
  const effectivePlaceholder =
    placeholderText ??
    pick(
      '编写 Markdown、[[WikiLinks]]、Observations 与 Relations…',
      'Write Markdown, [[WikiLinks]], observations, and relations…',
    );

  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);

  const themeCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const placeholderCompartmentRef = useRef(new Compartment());

  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const connectionIdRef = useRef(connectionId);
  const projectRef = useRef(project);
  const initialValueRef = useRef(value);

  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  connectionIdRef.current = connectionId;
  projectRef.current = project;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const wikiLinkSource = async (
      context: CompletionContext,
    ): Promise<CompletionResult | null> => {
      const match = context.matchBefore(/\[\[[^\]\n]*$/);
      if (!match) return null;

      const connId = connectionIdRef.current;
      const proj = projectRef.current;
      if (!connId || !proj) return null;

      const query = match.text.slice(2).trim();
      const options: Completion[] = [];
      const seen = new Set<string>();

      try {
        if (query.length > 0) {
          const res = await api.search(connId, {
            project: proj,
            query,
            mode: 'title',
            pageSize: 10,
            compact: true,
          });
          if (context.aborted) return null;
          for (const item of res.results) {
            const title = item.title?.trim();
            if (!title || seen.has(title)) continue;
            seen.add(title);
            options.push({
              label: title,
              detail: item.filePath || item.permalink || undefined,
              type: 'text',
              apply: buildApplyWikiLink(title),
            });
          }
        } else {
          const res = await api.findFiles(connId, proj, { pageSize: 12 });
          if (context.aborted) return null;
          for (const node of res.nodes) {
            if (node.type !== 'file') continue;
            const title = (node.title || node.name.replace(/\.md$/i, '')).trim();
            if (!title || seen.has(title)) continue;
            seen.add(title);
            options.push({
              label: title,
              detail: node.filePath || node.permalink || undefined,
              type: 'text',
              apply: buildApplyWikiLink(title),
            });
          }
        }
      } catch {
        return null;
      }

      if (options.length === 0) return null;

      return {
        from: match.from + 2,
        options,
      };
    };

    const saveKeymap = Prec.highest(
      keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            onSaveRef.current?.();
            return true;
          },
        },
      ]),
    );

    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: [
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        placeholderCompartmentRef.current.of(placeholder(effectivePlaceholder)),
        saveKeymap,
        autocompletion({
          override: [wikiLinkSource],
          activateOnTyping: true,
        }),
        themeCompartmentRef.current.of(
          theme === 'dark' ? [oneDark, darkThemeOverrides] : lightThemeExtension,
        ),
        readOnlyCompartmentRef.current.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: host,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Reconfigure placeholder without recreating editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: placeholderCompartmentRef.current.reconfigure(
        placeholder(effectivePlaceholder),
      ),
    });
  }, [effectivePlaceholder]);

  // Synchronize external controlled document updates while keeping cursor/scroll stable
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (value === currentDoc) return;

    const head = Math.min(view.state.selection.main.head, value.length);
    const anchor = Math.min(view.state.selection.main.anchor, value.length);
    view.dispatch({
      changes: { from: 0, to: currentDoc.length, insert: value },
      selection: { anchor, head },
    });
  }, [value]);

  // Reconfigure theme without recreating editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(
        theme === 'dark' ? [oneDark, darkThemeOverrides] : lightThemeExtension,
      ),
    });
  }, [theme]);

  // Reconfigure readOnly state without recreating editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  return (
    <div
      ref={hostRef}
      className={`h-full w-full overflow-hidden ${className}`}
    />
  );
}
