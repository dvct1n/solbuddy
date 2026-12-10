"use client";
import { useState } from "react";
import Icon from "./Icon";

export default function ShareRow({ url, text }: { url: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const x = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  return (
    <div className="row">
      <input readOnly value={url} aria-label="Share link" />
      <button
        className="secondary"
        onClick={() => {
          navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        <Icon name="copy" size={18} /> {copied ? "Copied" : "Copy link"}
      </button>
      <a className="button" href={x} target="_blank" rel="noreferrer"><Icon name="share" size={18} /> Share on X</a>
    </div>
  );
}
