import { createContext } from "react";

/**
 * Asks the AI to draw a broken diagram again. Null where that makes no sense:
 * outside the chat, in older answers, or while another answer is being written.
 */
export const DiagramRetry = createContext<(() => void) | null>(null);
