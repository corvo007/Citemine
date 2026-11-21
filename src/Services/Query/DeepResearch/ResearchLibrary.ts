import { createLibrary, findLibrary, getLibrary, renameLibrary } from "@/Services/Library/Management";
import { attachQueryLibrary } from "@/Services/Query/QueryRepository";
import { researchLibraryEventSchema } from "@/Types/Library";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { getLastDrEvent } from "./DrEventRepository";

/**
 * New and resumed runs keep the collection ID, regardless of when their title arrives. A resumed
 * run whose collection was deleted gets a new one; `created` says the run needs its creation event.
 */
export function prepareResearchLibrary(queryId: string, question: string, resumeLibraryId?: string) {
  const kept = resumeLibraryId != null ? findLibrary(resumeLibraryId) : null;
  if (resumeLibraryId != null && kept == null) {
    log.warn(
      { module: "DeepResearch" },
      `Collection ${resumeLibraryId} of ${queryId} was deleted; resuming into a new one`,
    );
  }
  const provisionalName = `DR: ${question.slice(0, 50)}`;
  const library = kept ?? createLibrary(provisionalName, question, "deep_research");
  const title = attachQueryLibrary(queryId, library.id);
  // Name it only while it carries the provisional name, so a resume keeps the user's own rename.
  const named =
    title != null && library.origin === "deep_research" && library.displayName === provisionalName
      ? renameLibrary(library.id, `DR: ${title}`)
      : library;
  return { library: named, created: kept == null };
}

/** Use the run's creation event so an old query's stale libraryId cannot rename another library. */
export function nameResearchLibrary(queryId: string, title: string): void {
  const event = getLastDrEvent(queryId, "dr_library_created");
  if (event == null) return; // If naming wins the race, preparation reads the stored title.
  const { libraryId } = researchLibraryEventSchema.parse(JSON.parse(event.data));
  if (getLibrary(libraryId).origin !== "deep_research") {
    throw new BadRequestError(`Run ${queryId} does not own a research library`);
  }
  renameLibrary(libraryId, `DR: ${title}`);
}
