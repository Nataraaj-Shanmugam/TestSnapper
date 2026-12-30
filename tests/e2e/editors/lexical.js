/** Lexical with rich text and undo. It answers every beforeinput itself. */
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical';
import { registerRichText } from '@lexical/rich-text';
import { createEmptyHistoryState, registerHistory } from '@lexical/history';

const root = document.getElementById('editor');
const editor = createEditor({ namespace: 'journeys', onError: (e) => { throw e; } });
root.contentEditable = 'true';
root.setAttribute('aria-label', 'Body');
editor.setRootElement(root);
registerRichText(editor);
registerHistory(editor, createEmptyHistoryState(), 300);
const line = (text) => { const p = $createParagraphNode(); if (text) p.append($createTextNode(text)); return p; };
window.Editor = {
  set: (lines) => editor.update(() => { $getRoot().clear().append(...lines.map(line)); }, { discrete: true }),
  below: (text) => editor.update(() => { $getRoot().append(line(text)); }, { discrete: true }),
  above: (text) => editor.update(() => { $getRoot().getFirstChild().insertBefore(line(text)); }, { discrete: true }),
};
window.Editor.set(['']);
