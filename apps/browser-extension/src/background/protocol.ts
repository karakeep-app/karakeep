import { MessageType } from "../utils/type";

export const NEW_BOOKMARK_REQUEST_KEY_NAME = "karakeep-new-bookmark";

export interface FetchResourceRequest {
  type: MessageType.FETCH_RESOURCE;
  url: string;
  headers?: Record<string, string>;
}

export interface FetchResourceResponse {
  success: boolean;
  status?: number;
  statusText?: string;
  url?: string;
  headers?: Record<string, string>;
  /** Base64-encoded body: extension messaging cannot carry binary data. */
  body?: string;
  error?: string;
}
