/**
 * Images in posts written through MCP.
 *
 * Every <img> in a body that points at an outside server is copied into
 * AnnounceKit's storage with the API's importImage, and its address replaced
 * by the stored image's link, so a saved post does not keep pointing at
 * someone else's server. A cover URL goes through importImage too, which also
 * answers an address that is already stored with that image's id.
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";

/** What the model tells the user about a picture it cannot pass to a tool. */
export const CHAT_ATTACHMENT_HELP =
  "A picture that exists only as an attachment in this chat cannot be passed to a tool: never say it was added. " +
  "Tell the user the ways that work: give a public URL of the image; in a client that can run commands, upload the " +
  "file with prepare_image_upload; or open the post with the edit_url from the tool result and drop the picture " +
  "into the editor (give them that link).";

/** One sentence per post or article tool on how images work, plus the chat-attachment case. */
export const imagesHelp = (withCover: boolean, item = "post") =>
  `Images: <img src="https://..."> in the body${withCover ? " and cover_image_url" : ""} are copied into AnnounceKit ` +
  `when the ${item} is saved; for a file on the user's computer use prepare_image_upload first. ${CHAT_ATTACHMENT_HELP}`;

/** Most images copied from a body per tool call. */
export const MAX_IMAGES_PER_CALL = 10;

export interface StoredImage {
  id: string;
  /** The stored image's address: use it in a body or as cover_image_url. */
  link: string;
}

export interface ImageNotCopied {
  url: string;
  reason: string;
}

export async function importImage(client: AnnouncekitClient, project_id: string, url: string): Promise<StoredImage> {
  const data = await client.graphql<{ importImage: StoredImage }>(
    `mutation ImportImage($project_id: ID!, $url: String!) {
       importImage(project_id: $project_id, url: $url) { id link }
     }`,
    { project_id, url },
  );
  return data.importImage;
}

// The src attribute of an <img> tag, double-, single- or un-quoted. Only finds
// addresses: the API sanitizes the body when the post is saved.
const IMG_SRC = /(<img\b[^>]*?\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

// The API treats an image address whose last path segment is a 32-hex image id
// as one of its stored images (and signs it when the post is saved), whatever
// the host, so those are left as they are.
const STORED = /(^|\/)[0-9a-f]{32}(\?|$)/;

const decode = (v: string) => v.trim().replace(/&amp;/g, "&");
const shorten = (v: string) => (v.length > 120 ? `${v.slice(0, 117)}...` : v);

/**
 * Copies the outside images of one or more bodies (one per locale) and returns
 * the bodies with the stored links. An image used in several bodies is copied
 * once. An image that cannot be copied keeps its address and is listed in
 * images_not_copied with the reason; it never blocks the save.
 */
export async function copyBodyImages(
  client: AnnouncekitClient,
  project_id: string,
  bodies: string[],
): Promise<{ bodies: string[]; images_not_copied: ImageNotCopied[] }> {
  const toCopy: string[] = [];
  const notCopied = new Map<string, string>();

  for (const body of bodies) {
    for (const m of body.matchAll(IMG_SRC)) {
      const src = decode(m[2] ?? m[3] ?? m[4] ?? "");
      if (!src || STORED.test(src) || toCopy.includes(src) || notCopied.has(src)) continue;
      if (!/^https?:\/\//i.test(src)) {
        notCopied.set(src, "Not a public http(s) URL. Upload the file with prepare_image_upload, or add the picture in the editor (edit_url).");
      } else if (toCopy.length >= MAX_IMAGES_PER_CALL) {
        notCopied.set(src, `At most ${MAX_IMAGES_PER_CALL} images are copied per call. Save the post again with the same body to copy the rest.`);
      } else {
        toCopy.push(src);
      }
    }
  }

  const links = new Map<string, string>();
  for (const url of toCopy) {
    try {
      links.set(url, (await importImage(client, project_id, url)).link);
    } catch (err) {
      notCopied.set(url, err instanceof Error ? err.message : String(err));
    }
  }

  const out = links.size
    ? bodies.map((body) =>
        body.replace(IMG_SRC, (whole, prefix: string, dq?: string, sq?: string, bare?: string) => {
          const link = links.get(decode(dq ?? sq ?? bare ?? ""));
          return link ? `${prefix}"${link.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"` : whole;
        }),
      )
    : bodies;

  return {
    bodies: out,
    images_not_copied: [...notCopied].map(([url, reason]) => ({ url: shorten(url), reason })),
  };
}

/**
 * The cover for savePost's image_id: "" removes it (null), a URL is copied
 * first (an already stored one is used as it is). A cover that cannot be
 * copied stops the tool before anything is saved.
 */
export async function resolveCover(
  client: AnnouncekitClient,
  project_id: string,
  cover_image_url: string,
): Promise<string | null> {
  if (cover_image_url.trim() === "") return null;
  try {
    return (await importImage(client, project_id, cover_image_url.trim())).id;
  } catch (err) {
    throw new Error(
      `The cover image could not be copied (${err instanceof Error ? err.message : String(err)}). Nothing was saved. ` +
        "Give a public image URL, upload the file with prepare_image_upload, or set the cover in the editor.",
    );
  }
}

/** The note that sends the user to the editor for pictures that could not be added here. */
export function imagesNote(images_not_copied: ImageNotCopied[], edit_url: string | undefined): string | undefined {
  if (!images_not_copied.length) return undefined;
  return (
    `${images_not_copied.length} image(s) could not be copied and keep their original address (see images_not_copied). ` +
    `Tell the user; they can add those pictures in the editor: ${edit_url ?? "the post's editor in the dashboard"}`
  );
}
