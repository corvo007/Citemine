import { createLibrary, getLibrary, renameLibrary } from "@/Services/Library/Management";
import { attachResearchLibrary } from "@/Services/Query/QueryRepository";
import { researchLibraryEventSchema } from "@/Types/Library";
import { BadRequestError } from "@/Lib/ApiError";
import { getLastDrEvent } from "./DrEventRepository";

/** New and resumed runs keep the collection ID, regardless of when their title arrives. */
export function prepareResearchLibrary(queryId: string, question: string, resumeLibraryId?: string) {
  const library =
    resumeLibraryId != null
      ? getLibrary(resumeLibraryId)
      : createLibrary(`DR: ${question.slice(0, 50)}`, question, "deep_research");
  const title = attachResearchLibrary(queryId, library.id);
  return title != null && library.origin === "deep_research" ? renameLibrary(library.id, `DR: ${title}`) : library;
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
