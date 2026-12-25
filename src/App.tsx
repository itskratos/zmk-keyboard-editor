import { type SubmitEvent, useEffect, useMemo, useState } from 'react';
import { type KeymapParser, replaceBinding, summarizeSupport } from './core';
import { loadParser } from './load-parser';

const EXAMPLE = `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>

#define NAV 1

/ {
    keymap {
        compatible = "zmk,keymap";

        base {
            display-name = "Base";
            bindings = <
                &kp Q  &kp W /* 😀 */  &lt NAV SPACE
            >;
        };

        nav {
            bindings = <&kp LEFT &kp RIGHT &trans>;
        };
    };
};
`;

/** Throwaway page to exercise the core in a browser. Not the editor's UI. */
export function App() {
  const [parser, setParser] = useState<KeymapParser>();
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    loadParser().then(
      (loaded) => setParser(loaded),
      (error: unknown) => setLoadError(String(error)),
    );
  }, []);

  return (
    <main>
      <h1>Parser test page</h1>
      {loadError !== undefined && <p role="alert">The parser could not be loaded: {loadError}</p>}
      {parser ? <Harness parser={parser} /> : <p>Loading parser...</p>}
      <p>
        <a href="./THIRD_PARTY_LICENSES.txt">Third-party licenses</a>
      </p>
    </main>
  );
}

function Harness({ parser }: { readonly parser: KeymapParser }) {
  const [source, setSource] = useState(EXAMPLE);
  const [layer, setLayer] = useState(0);
  const [binding, setBinding] = useState(0);
  const [newText, setNewText] = useState('&kp ESC');
  const [message, setMessage] = useState('');
  const document = useMemo(() => parser.parse(source), [parser, source]);
  const support = summarizeSupport(document);

  const submit = (event: SubmitEvent): void => {
    event.preventDefault();
    const result = replaceBinding(parser, document, { layer, binding }, newText);
    setMessage(result.ok ? 'Replaced.' : `Rejected: ${result.error.message}`);
    if (result.ok) setSource(result.document.source);
  };

  return (
    <>
      <label>
        Keymap source
        <textarea
          spellCheck={false}
          value={source}
          onChange={(event) => {
            setSource(event.target.value);
            setMessage('');
          }}
        />
      </label>

      <h2>Change a binding</h2>
      <form onSubmit={submit}>
        <label>
          Layer position{' '}
          <input type="number" min={0} value={layer} onChange={(e) => setLayer(e.target.valueAsNumber)} />
        </label>
        <label>
          Binding position{' '}
          <input type="number" min={0} value={binding} onChange={(e) => setBinding(e.target.valueAsNumber)} />
        </label>
        <label>
          New binding <input value={newText} onChange={(e) => setNewText(e.target.value)} />
        </label>
        <button type="submit">Replace</button>
      </form>
      <p role="status">{message}</p>

      <h2>
        Layers ({support.level}, {support.editableLayers} of {support.totalLayers} editable)
      </h2>
      <ol start={0}>
        {document.layers.map(({ name, displayName, index, editable, bindings, sensorBindings }) => (
          <li key={name}>
            <strong>{displayName ?? name}</strong> (layer {index ?? 'unknown'}, {editable ? 'editable' : 'read-only'})
            <br />
            <code>{bindings?.items.map((item, i) => `${i}: ${item.text}`).join(' | ')}</code>
            {sensorBindings && (
              <>
                <br />
                Sensors: <code>{sensorBindings.items.map((item) => item.text).join(' | ')}</code>
              </>
            )}
          </li>
        ))}
      </ol>

      <h2>Diagnostics ({document.diagnostics.length})</h2>
      <ul>
        {document.diagnostics.map(({ severity, code, message: text, position, range, layer: name }) => (
          <li key={`${code}:${range.start}:${range.end}:${name}:${text}`}>
            {severity} {position.line}:{position.column} [{code}] {name && `${name}: `}
            {text}
          </li>
        ))}
      </ul>

      <h2>Resulting text</h2>
      <pre data-testid="result">{source}</pre>
    </>
  );
}
