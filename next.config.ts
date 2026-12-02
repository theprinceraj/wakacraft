import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
	/* config options here */
	cacheComponents: true,
	// Public profiles live at /@username like WakaTime's; `@` folders are reserved for parallel routes, so rewrite.
	async rewrites() {
		return [{ source: '/@:username', destination: '/u/:username' }];
	},
	// X frames the GitHub Wrapped skyline inside posts (a player card); nothing else may frame it. frame-ancestors
	// checks every ancestor, so a tweet embedded on another site shows the card's image rather than the player.
	async headers() {
		return [
			{
				source: '/github-wrapped/:username/embed',
				headers: [
					{
						key: 'Content-Security-Policy',
						value: "frame-ancestors 'self' https://x.com https://*.x.com https://twitter.com https://*.twitter.com",
					},
				],
			},
		];
	},
	partialPrefetching: true,
	turbopack: {
		rules: {
			'*.css': {
				loaders: ['@tailwindcss/turbopack'],
				as: '*.css',
			},
		},
	},
};

export default nextConfig;
