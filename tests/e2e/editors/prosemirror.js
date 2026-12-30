/** ProseMirror with its example setup (lists, smart quotes, undo), as its site shows it. */
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { Schema } from 'prosemirror-model';
import { schema as basic } from 'prosemirror-schema-basic';
import { addListNodes } from 'prosemirror-schema-list';
import { exampleSetup } from 'prosemirror-example-setup';

const schema = new Schema({ nodes: addListNodes(basic.spec.nodes, 'paragraph block*', 'block'), marks: basic.spec.marks });
const line = (text) => schema.node('paragraph', null, text ? [schema.text(text)] : []);
const doc = (lines) => schema.node('doc', null, lines.map(line));
const view = new EditorView(document.getElementById('editor'), {
  state: EditorState.create({ doc: doc(['']), plugins: exampleSetup({ schema, menuBar: false }) }),
  attributes: { 'aria-label': 'Body' },
});
window.Editor = {
  set: (lines) => view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, doc(lines).content)),
  below: (text) => view.dispatch(view.state.tr.insert(view.state.doc.content.size, line(text))),
  above: (text) => view.dispatch(view.state.tr.insert(0, line(text))),
};
