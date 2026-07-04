import esbuild from "esbuild";
esbuild.build({
	entryPoints: ["src/index.ts"],
	outfile: "dist/index.js",
	format: "esm",
	bundle: false,
	platform: "node",
	target: "esnext",
	banner: {
		js: "#!/usr/bin/env node",
	},
	minify: true,
	supported: {
		"top-level-await": true,
	},
});
