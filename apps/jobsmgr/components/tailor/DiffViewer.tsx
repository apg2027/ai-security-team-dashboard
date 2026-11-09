'use client';

import { useMemo } from 'react';

interface DiffViewerProps {
  original: string;
  modified: string;
  /** showDiff=false → highlight mode (default); showDiff=true → full ins/del diff */
  showDiff: boolean;
}

interface DiffSegment {
  type: 'equal' | 'insert' | 'delete';
  text: string;
}

function computeWordDiff(original: string, modified: string): DiffSegment[] {
  // Split preserving whitespace tokens so reconstruction is lossless
  const origWords = original.split(/(\s+)/);
  const modWords = modified.split(/(\s+)/);

  const m = origWords.length;
  const n = modWords.length;

  // Build LCS table
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (origWords[i - 1] === modWords[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // Backtrack to build segment list (built in reverse, then reversed)
  const stack: DiffSegment[] = [];
  let i = m;
  let j = n;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && origWords[i - 1] === modWords[j - 1]) {
      stack.push({ type: 'equal', text: origWords[i - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      stack.push({ type: 'insert', text: modWords[j - 1] });
      j--;
    } else {
      stack.push({ type: 'delete', text: origWords[i - 1] });
      i--;
    }
  }

  // Reverse and merge consecutive same-type segments
  const segments: DiffSegment[] = [];
  for (let k = stack.length - 1; k >= 0; k--) {
    const seg = stack[k];
    if (segments.length > 0 && segments[segments.length - 1].type === seg.type) {
      segments[segments.length - 1].text += seg.text;
    } else {
      segments.push({ ...seg });
    }
  }

  return segments;
}

export function DiffViewer({ original, modified, showDiff }: DiffViewerProps) {
  const segments = useMemo(
    () => computeWordDiff(original, modified),
    [original, modified]
  );

  if (!showDiff) {
    // Highlight mode: render modified text with inserted words underlined in green
    return (
      <div className="text-sm text-text-primary leading-relaxed whitespace-pre-wrap font-sans">
        {segments.map((seg, idx) => {
          if (seg.type === 'delete') return null;
          if (seg.type === 'insert') {
            return (
              <ins
                key={idx}
                className="bg-green-900/30 text-green-300 not-italic"
                style={{ textDecoration: 'none', borderBottom: '1px solid rgba(34,197,94,0.5)' }}
              >
                {seg.text}
              </ins>
            );
          }
          return <span key={idx}>{seg.text}</span>;
        })}
      </div>
    );
  }

  // Full diff mode: show both deletions and insertions
  return (
    <div className="text-sm text-text-primary leading-relaxed whitespace-pre-wrap font-sans">
      {segments.map((seg, idx) => {
        if (seg.type === 'delete') {
          return (
            <del
              key={idx}
              className="bg-red-900/30 text-red-400"
              style={{ textDecorationColor: 'rgba(248,113,113,0.5)' }}
            >
              {seg.text}
            </del>
          );
        }
        if (seg.type === 'insert') {
          return (
            <ins
              key={idx}
              className="bg-green-900/30 text-green-300 not-italic"
              style={{ textDecoration: 'underline', textDecorationColor: 'rgba(34,197,94,0.5)' }}
            >
              {seg.text}
            </ins>
          );
        }
        return <span key={idx}>{seg.text}</span>;
      })}
    </div>
  );
}
