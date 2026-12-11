import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import 'monaco-editor/languages/definitions/css/register';
import 'monaco-editor/languages/definitions/html/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/language/typescript/monaco.contribution';
import '../../../node_modules/monaco-editor/min/vs/editor/editor.main.css';

type Language = 'html' | 'css' | 'javascript';

interface Props {
  value: string;
  language: Language;
  readOnly: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
}

const monacoGlobal = globalThis as typeof globalThis & {
  MonacoEnvironment?: { getWorker: (_workerId: string, label: string) => Worker };
};

monacoGlobal.MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker();
    if (label === 'javascript' || label === 'typescript') return new TypeScriptWorker();
    return new EditorWorker();
  },
};

export function MonacoSourceEditor({ value, language, readOnly, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const changeCallback = useRef(onChange);
  const saveCallback = useRef(onSave);

  useEffect(() => { changeCallback.current = onChange; }, [onChange]);
  useEffect(() => { saveCallback.current = onSave; }, [onSave]);

  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.create(host.current, {
      value,
      language,
      theme: 'vs-dark',
      readOnly,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      smoothScrolling: false,
      cursorBlinking: 'solid',
      fontSize: 13,
      tabSize: 2,
      ariaLabel: 'Source editor',
    });
    editor.current = instance;
    const contentSubscription = instance.onDidChangeModelContent(() => {
      changeCallback.current(instance.getValue());
    });
    const saveAction = instance.addAction({
      id: 'classroom-save-source',
      label: 'Save source file',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => saveCallback.current(),
    });

    return () => {
      contentSubscription.dispose();
      saveAction.dispose();
      instance.dispose();
      editor.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = editor.current;
    const model = instance?.getModel();
    if (model && model.getLanguageId() !== language) {
      monaco.editor.setModelLanguage(model, language);
    }
    if (instance && instance.getValue() !== value) instance.setValue(value);
    instance?.updateOptions({ readOnly });
  }, [language, readOnly, value]);

  return <div className="monaco-host" ref={host} />;
}
