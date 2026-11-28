(function (global) {
    'use strict';

    const outlineMaterials = new WeakMap();
    const DEFAULT_OUTLINE_COLOR = 0x000000;
    const DEFAULT_GRADIENT_STEPS = 4;

    function setTextureColorSpace(THREE, texture) {
        if (THREE.SRGBColorSpace !== undefined && 'colorSpace' in texture) {
            texture.colorSpace = THREE.SRGBColorSpace;
        } else if (THREE.sRGBEncoding !== undefined) {
            texture.encoding = THREE.sRGBEncoding;
        }
    }

    function createToonGradientMap(THREE, steps = DEFAULT_GRADIENT_STEPS) {
        if (!Number.isInteger(steps) || steps < 2) {
            throw new RangeError('Toon gradient requires at least two steps.');
        }

        const data = new Uint8Array(steps * 4);
        for (let i = 0; i < steps; i++) {
            const value = Math.round(((i + 1) / steps) * 255);
            const offset = i * 4;
            data[offset] = value;
            data[offset + 1] = value;
            data[offset + 2] = value;
            data[offset + 3] = 255;
        }

        const texture = new THREE.DataTexture(data, steps, 1, THREE.RGBAFormat);
        texture.minFilter = THREE.NearestFilter;
        texture.magFilter = THREE.NearestFilter;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        return texture;
    }

    function createSuitFabricTexture(THREE, options = {}) {
        const size = options.size || 256;
        const repeat = options.repeat || 3;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (!context) {
            throw new Error('Unable to create the suit fabric texture canvas.');
        }

        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, size, size);
        context.strokeStyle = 'rgba(95, 105, 175, 0.28)';
        context.lineWidth = Math.max(1, size / 128);
        context.setLineDash([size / 42, size / 64]);
        context.strokeRect(size / 32, size / 32, size * 15 / 16, size * 15 / 16);

        const texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(repeat, repeat);
        setTextureColorSpace(THREE, texture);
        return texture;
    }

    function hexToRgb(color) {
        if (typeof color === 'number' && Number.isFinite(color)) {
            return {
                r: (color >> 16) & 255,
                g: (color >> 8) & 255,
                b: color & 255
            };
        }
        if (typeof color === 'string' && /^#?[0-9a-f]{6}$/i.test(color)) {
            const value = parseInt(color.replace('#', ''), 16);
            return {
                r: (value >> 16) & 255,
                g: (value >> 8) & 255,
                b: value & 255
            };
        }
        throw new TypeError('Visor base color must be a numeric hex or #RRGGBB string.');
    }

    function shadeColor(color, factor) {
        const channel = value => Math.max(0, Math.min(255, Math.round(value * factor)));
        const rgb = hexToRgb(color);
        return `rgb(${channel(rgb.r)}, ${channel(rgb.g)}, ${channel(rgb.b)})`;
    }

    function createVisorTexture(THREE, options = {}) {
        const size = options.size || 1024;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (!context) {
            throw new Error('Unable to create the visor texture canvas.');
        }

        const gradient = context.createRadialGradient(
            size * 0.45,
            size * 0.43,
            size * 0.078,
            size * 0.5,
            size * 0.5,
            size * 0.493
        );
        if (options.baseColor === undefined) {
            gradient.addColorStop(0, '#3a2054');
            gradient.addColorStop(0.56, '#251336');
            gradient.addColorStop(0.84, '#150821');
            gradient.addColorStop(1, '#090310');
        } else {
            gradient.addColorStop(0, shadeColor(options.baseColor, 1));
            gradient.addColorStop(0.56, shadeColor(options.baseColor, 0.62));
            gradient.addColorStop(0.84, shadeColor(options.baseColor, 0.35));
            gradient.addColorStop(1, shadeColor(options.baseColor, 0.15));
        }

        context.fillStyle = gradient;
        context.fillRect(0, 0, size, size);

        const texture = new THREE.CanvasTexture(canvas);
        texture.anisotropy = 8;
        setTextureColorSpace(THREE, texture);
        return texture;
    }

    function makeToonMaterial(THREE, gradientMap, color, extraProperties = {}) {
        return new THREE.MeshToonMaterial({
            color,
            gradientMap,
            ...extraProperties
        });
    }

    function getOutlineMaterial(THREE, color = DEFAULT_OUTLINE_COLOR) {
        let materials = outlineMaterials.get(THREE);
        if (!materials) {
            materials = new Map();
            outlineMaterials.set(THREE, materials);
        }
        if (!materials.has(color)) {
            materials.set(color, new THREE.MeshBasicMaterial({
                color,
                side: THREE.BackSide
            }));
        }
        return materials.get(color);
    }

    function addOutline(
        THREE,
        mesh,
        scaleFactor = 1.06,
        color = DEFAULT_OUTLINE_COLOR,
        minScale = 1.03
    ) {
        if (!mesh || !mesh.geometry) {
            throw new TypeError('An outline requires a mesh with geometry.');
        }

        const outlineMesh = new THREE.Mesh(mesh.geometry, getOutlineMaterial(THREE, color));
        const safeScale = value => Math.max(value, minScale);
        if (typeof scaleFactor === 'number') {
            const scale = safeScale(scaleFactor);
            outlineMesh.scale.set(scale, scale, scale);
        } else {
            const scale = Array.isArray(scaleFactor)
                ? scaleFactor
                : [scaleFactor.x, scaleFactor.y, scaleFactor.z];
            outlineMesh.scale.set(
                safeScale(scale[0]),
                safeScale(scale[1]),
                safeScale(scale[2])
            );
        }
        outlineMesh.renderOrder = -1;
        mesh.add(outlineMesh);
        return outlineMesh;
    }

    function createStyle(THREE, options = {}) {
        const gradientMap = createToonGradientMap(
            THREE,
            options.gradientSteps || DEFAULT_GRADIENT_STEPS
        );
        const visorTexture = options.createVisorTexture === false
            ? null
            : createVisorTexture(THREE, options.visor);
        return {
            gradientMap,
            suitFabricTexture: createSuitFabricTexture(THREE, options.fabric),
            visorTexture,
            makeToonMaterial(color, extraProperties) {
                return makeToonMaterial(THREE, gradientMap, color, extraProperties);
            },
            createVisorTexture(textureOptions) {
                return createVisorTexture(THREE, textureOptions);
            },
            getOutlineMaterial(color) {
                return getOutlineMaterial(THREE, color);
            },
            addOutline(mesh, scaleFactor, color, minScale) {
                return addOutline(THREE, mesh, scaleFactor, color, minScale);
            }
        };
    }

    global.CelShaded = Object.freeze({
        DEFAULT_OUTLINE_COLOR,
        DEFAULT_GRADIENT_STEPS,
        createStyle,
        createToonGradientMap,
        createSuitFabricTexture,
        createVisorTexture,
        makeToonMaterial,
        getOutlineMaterial,
        addOutline
    });
})(globalThis);
