'use client';

import { useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { splitChatTextLinks } from '@/lib/chat-text-links';

const subscribeNothing = () => () => {};
const readOrigin = () => window.location.origin;
const serverOrigin = () => null;

/**
 * A chat text with its web addresses made tappable, as React nodes (never HTML). The shells already send every
 * non-app address to the system browser, so an external link needs nothing native.
 */
export function ChatTextWithLinks({ text }: { text: string }) {
  // The server cannot know the origin; until hydration ends every teameet address is treated as external.
  const origin = useSyncExternalStore(subscribeNothing, readOrigin, serverOrigin);
  const parts = useMemo(() => splitChatTextLinks(text, origin), [text, origin]);

  return (
    <>
      {parts.map((part, index) => {
        if (part.kind === 'text') return part.text;
        // prefetch is off: a link someone else typed must not make this page request its destination unasked.
        return part.internal ? (
          <Link key={index} href={part.href} prefetch={false} className="tm-chat-link">{part.text}</Link>
        ) : (
          <a key={index} href={part.href} target="_blank" rel="noopener noreferrer nofollow ugc" className="tm-chat-link">{part.text}</a>
        );
      })}
    </>
  );
}
