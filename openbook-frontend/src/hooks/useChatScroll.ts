import { useCallback, useEffect, useRef, useState } from "react";

/** How close to the end still counts as being at the end. */
const NEAR_END = 32;
/** Room left above a question after jumping to it. */
const JUMP_MARGIN = 16;

const scrollBehavior = (): ScrollBehavior =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";

const distanceToEnd = (el: HTMLElement) =>
  el.scrollHeight - el.clientHeight - el.scrollTop;

/**
 * Scrolling for a chat. The view follows new text while the student is at the
 * end and stays put once they scroll up to read something.
 *
 * Mark the first element of each question with `data-question`; `visible` is
 * the range of questions (with their answers) currently on screen.
 */
export function useChatScroll(chatId: string) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastTop = useRef(0);
  const [atEnd, setAtEnd] = useState(true);
  const [visible, setVisible] = useState({ first: 0, last: 0 });

  const questions = () =>
    Array.from(
      contentRef.current?.querySelectorAll<HTMLElement>("[data-question]") ??
        [],
    );

  const measure = useCallback(() => {
    const scroller = scrollerRef.current;
    // the chat stays mounted, with no size, while another tab is open
    if (!scroller?.clientHeight) return;
    setAtEnd(distanceToEnd(scroller) < NEAR_END);

    const { top, bottom } = scroller.getBoundingClientRect();
    let first = 0;
    let last = 0;
    questions().forEach((el, i) => {
      const y = el.getBoundingClientRect().top;
      if (y <= top + JUMP_MARGIN + 1) first = i;
      if (y < bottom) last = i;
    });
    setVisible((prev) =>
      prev.first === first && prev.last === last ? prev : { first, last },
    );
  }, []);

  const onScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller?.clientHeight) return;
    const distance = distanceToEnd(scroller);
    if (scroller.scrollTop < lastTop.current && distance > 2) {
      following.current = false;
    } else if (distance < NEAR_END) {
      following.current = true;
    }
    lastTop.current = scroller.scrollTop;
    measure();
  }, [measure]);

  // Runs whenever a message, streamed text or the window changes the layout.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    following.current = true;
    const update = () => {
      if (!scroller.clientHeight) return;
      if (following.current) scroller.scrollTop = scroller.scrollHeight;
      measure();
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    observer.observe(content);
    return () => observer.disconnect();
  }, [chatId, measure]);

  const scrollToEnd = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    following.current = true;
    scroller.scrollTo({
      top: scroller.scrollHeight,
      behavior: scrollBehavior(),
    });
  }, []);

  const scrollToQuestion = useCallback((index: number) => {
    const scroller = scrollerRef.current;
    const target = questions()[index];
    if (!scroller || !target) return;
    following.current = false;
    scroller.scrollTo({
      top:
        scroller.scrollTop +
        target.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        JUMP_MARGIN,
      behavior: scrollBehavior(),
    });
  }, []);

  return {
    scrollerRef,
    contentRef,
    onScroll,
    atEnd,
    visible,
    scrollToEnd,
    scrollToQuestion,
  };
}
