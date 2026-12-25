'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ChatRoomModel } from './community.types';

export type ChatCategory = ChatRoomModel['type'] | '전체';

/** `/chat?category=team_contact` — 마이 메뉴·팀 관리 메뉴의 "받은 컨택" 입구가 팀컨택 필터로 바로 연다. */
function initialChatCategory(category: string | null): ChatCategory {
  return category === 'team_contact' ? '팀컨택' : '전체';
}

function useListStateValue() {
  const [picked, setPicked] = useState<{ category: ChatCategory; appliedParam: string | null }>({ category: '전체', appliedParam: null });
  const [showEnded, setShowEnded] = useState(false);
  const [showEndedMatches, setShowEndedMatches] = useState(false);
  return { picked, setPicked, showEnded, setShowEnded, showEndedMatches, setShowEndedMatches };
}

const ChatListStateContext = createContext<ReturnType<typeof useListStateValue> | null>(null);

/** Lives in the chat layout: `/chat` and `/chat/[id]` are separate pages, so page state would reset between them. */
export function ChatListStateProvider({ children }: { children: ReactNode }) {
  return <ChatListStateContext.Provider value={useListStateValue()}>{children}</ChatListStateContext.Provider>;
}

/** Without the provider (a page rendered on its own) the state is the page's own. */
export function useChatListState(categoryParam: string | null) {
  const shared = useContext(ChatListStateContext);
  const own = useListStateValue();
  const { picked, setPicked, ...groups } = shared ?? own;
  // A room URL has no query, so a missing one on arrival must not overwrite the chip. The same one coming back
  // (history back from a room) must not either. Only a new query, or a change while this page stays, selects.
  const arrivingParam = categoryParam !== null && categoryParam !== picked.appliedParam;
  const selectedCategory = arrivingParam ? initialChatCategory(categoryParam) : picked.category;
  const previousParam = useRef(categoryParam);
  useEffect(() => {
    const changedHere = previousParam.current !== categoryParam;
    previousParam.current = categoryParam;
    if (changedHere || arrivingParam) setPicked({ category: initialChatCategory(categoryParam), appliedParam: categoryParam });
  }, [categoryParam, arrivingParam, setPicked]);
  const setSelectedCategory = (category: ChatCategory) => setPicked((current) => ({ ...current, category }));
  return { selectedCategory, setSelectedCategory, ...groups };
}
