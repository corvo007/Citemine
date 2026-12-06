import { Composition } from "remotion";
import { CiteDemo } from "./CiteDemo";
import { Pilot, PILOT_FRAMES } from "./Pilot";
import { Promo, PROMO_FRAMES } from "./Promo/Promo";

export const Root = () => (
  <>
    <Composition id="Promo" component={Promo} durationInFrames={PROMO_FRAMES} fps={30} width={1920} height={1080} />
    <Composition id="Pilot" component={Pilot} durationInFrames={PILOT_FRAMES} fps={30} width={1920} height={1080} />
    <Composition id="CiteDemo" component={CiteDemo} durationInFrames={330} fps={30} width={1920} height={1080} />
  </>
);
