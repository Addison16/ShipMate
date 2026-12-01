/**
 * React for apps that agents write in a chat. Built as one plain script (see lib/app-frame.ts)
 * and copied into the app's locked frame, which cannot load anything from the network. It puts
 * React where both kinds of app code look for it: the `React` and `ReactDOM` globals of the
 * old CDN scripts, and the modules an app imports.
 */
import * as React from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";

type Root = ReturnType<typeof ReactDOMClient.createRoot>;
const roots = new WeakMap<Element, Root>();

/** `ReactDOM.render` was removed in React 19, but older examples still call it. */
function render(element: React.ReactNode, container: Element) {
  let root = roots.get(container);
  if (!root) {
    root = ReactDOMClient.createRoot(container);
    roots.set(container, root);
  }
  root.render(element);
}

const dom = { ...ReactDOM, ...ReactDOMClient, render };
const scope = globalThis as unknown as Record<string, unknown>;
scope.React = React;
scope.ReactDOM = dom;
scope.__shipmateModules = {
  react: React,
  "react-dom": dom,
  "react-dom/client": dom,
  "react/jsx-runtime": JsxRuntime,
  "react/jsx-dev-runtime": JsxRuntime,
};
