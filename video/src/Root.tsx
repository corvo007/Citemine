import { Composition } from "remotion";
import { CiteDemo } from "./CiteDemo";

export const Root = () => (
  <Composition id="CiteDemo" component={CiteDemo} durationInFrames={330} fps={30} width={1920} height={1080} />
);
