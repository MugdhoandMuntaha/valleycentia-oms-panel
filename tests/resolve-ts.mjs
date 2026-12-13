import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

function resolveCandidateFile(baseFilePath) {
    const candidates = [
        baseFilePath,
        `${baseFilePath}.ts`,
        `${baseFilePath}.tsx`,
        `${baseFilePath}.mts`,
        path.join(baseFilePath, 'index.ts'),
        path.join(baseFilePath, 'index.tsx'),
    ];
    for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return pathToFileURL(candidate).href;
        }
    }
    return null;
}

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier.startsWith('@/')) {
            const targetPath = path.join(SRC_ROOT, specifier.slice(2));
            const resolved = resolveCandidateFile(targetPath);
            if (resolved) {
                return nextResolve(resolved, context);
            }
        }

        if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
            const parentDir = path.dirname(fileURLToPath(context.parentURL));
            const targetPath = path.resolve(parentDir, specifier);
            const resolved = resolveCandidateFile(targetPath);
            if (resolved) {
                return nextResolve(resolved, context);
            }
        }

        return nextResolve(specifier, context);
    },
});
