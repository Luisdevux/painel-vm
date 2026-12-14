import { lazy, Suspense, useEffect, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { Skeleton } from '@/components/ui/skeleton';

const ReactCodeMirrorLazy = lazy(async () => {
  const [cmMod, darkMod] = await Promise.all([
    import('@uiw/react-codemirror'),
    import('@codemirror/theme-one-dark'),
  ]);
  const CodeMirror = cmMod.default;
  const oneDark = darkMod.oneDark;
  return {
    default: function LoadedCodeMirror(props: {
      value: string;
      height?: string;
      themeMode: 'dark' | 'light';
      extensions: Extension[];
      readOnly?: boolean;
      className?: string;
      onChange?: (val: string) => void;
    }) {
      return (
        <CodeMirror
          value={props.value}
          height={props.height}
          theme={props.themeMode === 'dark' ? oneDark : 'light'}
          extensions={props.extensions}
          readOnly={props.readOnly}
          editable={!props.readOnly}
          onChange={props.onChange}
          className={props.className}
        />
      );
    },
  };
});

export type CodeEditorLanguage = 'json' | 'yaml' | 'javascript' | 'python' | 'markdown' | 'plain';

async function loadLanguageExtension(lang: CodeEditorLanguage): Promise<Extension[]> {
  switch (lang) {
    case 'json': {
      const m = await import('@codemirror/lang-json');
      return [m.json()];
    }
    case 'yaml': {
      const m = await import('@codemirror/lang-yaml');
      return [m.yaml()];
    }
    case 'javascript': {
      const m = await import('@codemirror/lang-javascript');
      return [m.javascript({ typescript: true, jsx: true })];
    }
    case 'python': {
      const m = await import('@codemirror/lang-python');
      return [m.python()];
    }
    case 'markdown': {
      const m = await import('@codemirror/lang-markdown');
      return [m.markdown()];
    }
    default:
      return [];
  }
}

export interface LazyCodeEditorProps {
  value: string;
  language?: CodeEditorLanguage;
  height?: string;
  themeMode: 'dark' | 'light';
  readOnly?: boolean;
  className?: string;
  onChange?: (val: string) => void;
}

export function LazyCodeEditor({
  value,
  language = 'plain',
  height = '400px',
  themeMode,
  readOnly = false,
  className,
  onChange,
}: LazyCodeEditorProps) {
  const [extensions, setExtensions] = useState<Extension[]>([]);

  useEffect(() => {
    let active = true;
    void loadLanguageExtension(language)
      .then((exts) => {
        if (active) setExtensions(exts);
      })
      .catch(() => {
        if (active) setExtensions([]);
      });
    return () => {
      active = false;
    };
  }, [language]);

  return (
    <Suspense fallback={<Skeleton className="w-full" style={{ height }} />}>
      <ReactCodeMirrorLazy
        value={value}
        height={height}
        themeMode={themeMode}
        extensions={extensions}
        readOnly={readOnly}
        className={className}
        onChange={onChange}
      />
    </Suspense>
  );
}
