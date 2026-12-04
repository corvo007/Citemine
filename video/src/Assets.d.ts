// Media imported from video/assets resolve to URLs through Remotion's bundler (asset/resource).
declare module "*.mp4" {
  const url: string;
  export default url;
}
declare module "*.mp3" {
  const url: string;
  export default url;
}
declare module "*.wav" {
  const url: string;
  export default url;
}
declare module "*.woff2" {
  const url: string;
  export default url;
}
