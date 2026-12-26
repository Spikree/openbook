import { createContext } from "react";

/**
 * Sends the AI a request to redo something that did not work. Null where that
 * makes no sense: outside the chat, in older answers, or while another answer
 * is being written.
 */
export const AskAgain = createContext<((request: string) => void) | null>(null);
