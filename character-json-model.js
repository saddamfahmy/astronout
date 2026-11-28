(function (global) {
    'use strict';

    function resolveValue(value, config) {
        if (Array.isArray(value)) {
            return value.map(item => resolveValue(item, config));
        }
        if (!value || typeof value !== 'object') return value;
        if (typeof value.$ref === 'string') {
            const path = value.$ref.split('.');
            if (path.shift() !== 'config') {
                throw new Error(`Referensi model tidak valid: ${value.$ref}`);
            }
            return path.reduce((current, key) => {
                if (!current || !Object.prototype.hasOwnProperty.call(current, key)) {
                    throw new Error(`Referensi model tidak ditemukan: ${value.$ref}`);
                }
                return current[key];
            }, config);
        }
        if (Array.isArray(value.$multiply)) {
            return value.$multiply.reduce(
                (product, item) => product * resolveValue(item, config),
                1
            );
        }
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
                key,
                resolveValue(item, config)
            ])
        );
    }

    function createLoftGeometry(THREE, definition) {
        const { sections, radialSegments } = definition;
        if (!Array.isArray(sections) || sections.length < 2 ||
            !Number.isInteger(radialSegments) || radialSegments < 3 ||
            sections.some(section =>
                !Number.isFinite(section.y) ||
                !Number.isFinite(section.radiusX) ||
                !Number.isFinite(section.radiusZ) ||
                !Number.isFinite(section.centerZ) ||
                section.radiusX <= 0 ||
                section.radiusZ <= 0
            )) {
            throw new Error('Definisi geometri loft astronot tidak valid.');
        }

        const positions = [];
        const uvs = [];
        const indices = [];
        sections.forEach((section, row) => {
            for (let segment = 0; segment <= radialSegments; segment++) {
                const angle = (segment / radialSegments) * Math.PI * 2;
                positions.push(
                    Math.cos(angle) * section.radiusX,
                    section.y,
                    section.centerZ + Math.sin(angle) * section.radiusZ
                );
                uvs.push(segment / radialSegments, row / (sections.length - 1));
            }
        });

        for (let row = 0; row < sections.length - 1; row++) {
            for (let segment = 0; segment < radialSegments; segment++) {
                const top = row * (radialSegments + 1) + segment;
                const bottom = top + radialSegments + 1;
                indices.push(top, top + 1, bottom, top + 1, bottom + 1, bottom);
            }
        }

        const topCenter = positions.length / 3;
        positions.push(0, sections[0].y, sections[0].centerZ);
        uvs.push(0.5, 0.5);
        const bottomCenter = positions.length / 3;
        const lastSection = sections[sections.length - 1];
        positions.push(0, lastSection.y, lastSection.centerZ);
        uvs.push(0.5, 0.5);
        for (let segment = 0; segment < radialSegments; segment++) {
            indices.push(
                topCenter,
                segment + 1,
                segment,
                bottomCenter,
                (sections.length - 1) * (radialSegments + 1) + segment,
                (sections.length - 1) * (radialSegments + 1) + segment + 1
            );
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        return geometry;
    }

    function createGeometry(THREE, definition, config) {
        const args = resolveValue(definition.args || [], config);
        if (definition.type === 'tube') {
            const curve = new THREE.CatmullRomCurve3(
                definition.points.map(point => new THREE.Vector3(...point))
            );
            return new THREE.TubeGeometry(
                curve,
                definition.tubularSegments,
                definition.radius,
                definition.radialSegments,
                definition.closed
            );
        }
        if (definition.type === 'loft') {
            return createLoftGeometry(THREE, definition);
        }
        const constructors = {
            box: THREE.BoxGeometry,
            capsule: THREE.CapsuleGeometry,
            cone: THREE.ConeGeometry,
            cylinder: THREE.CylinderGeometry,
            icosahedron: THREE.IcosahedronGeometry,
            ring: THREE.RingGeometry,
            sphere: THREE.SphereGeometry,
            torus: THREE.TorusGeometry
        };
        const Geometry = constructors[definition.type];
        if (!Geometry) {
            throw new Error(`Jenis geometri model tidak didukung: ${definition.type}`);
        }
        return new Geometry(...args);
    }

    function createTexture(THREE, style, definition, config, textureCache) {
        if (!definition) return null;
        const options = resolveValue(
            typeof definition === 'string' ? { type: definition } : definition,
            config
        );
        const key = options.type === 'visor'
            ? `visor:${options.baseColor === undefined ? 'default' : options.baseColor}`
            : options.type;
        if (textureCache.has(key)) return textureCache.get(key);

        let texture;
        if (options.type === 'fabric') {
            texture = style.suitFabricTexture;
        } else if (options.type === 'visor') {
            texture = options.baseColor === undefined && style.visorTexture
                ? style.visorTexture
                : style.createVisorTexture(
                    options.baseColor === undefined ? undefined : { baseColor: options.baseColor }
                );
        } else {
            throw new Error(`Jenis tekstur karakter tidak didukung: ${options.type}`);
        }
        textureCache.set(key, texture);
        return texture;
    }

    function createMaterial(
        THREE,
        style,
        definition,
        config,
        materials,
        materialCache,
        textureCache
    ) {
        const materialName = typeof definition === 'string' ? definition : null;
        if (materialName && materialCache.has(materialName)) {
            return materialCache.get(materialName);
        }
        if (materialName) {
            definition = materials && materials[materialName];
            if (!definition) {
                throw new Error(`Material karakter tidak ditemukan: ${materialName}`);
            }
        }

        const { type, map: mapDefinition, side: sideName, ...rawProperties } = definition;
        const properties = resolveValue(rawProperties, config);
        if (mapDefinition) {
            properties.map = createTexture(
                THREE,
                style,
                mapDefinition,
                config,
                textureCache
            );
        }
        if (sideName) {
            const sides = {
                back: THREE.BackSide,
                double: THREE.DoubleSide,
                front: THREE.FrontSide
            };
            if (!Object.prototype.hasOwnProperty.call(sides, sideName)) {
                throw new Error(`Sisi material karakter tidak didukung: ${sideName}`);
            }
            properties.side = sides[sideName];
        }

        let material;
        if (type === 'toon') {
            const color = properties.color === undefined ? 0xffffff : properties.color;
            delete properties.color;
            material = style.makeToonMaterial(color, properties);
        } else if (type === 'basic') {
            material = new THREE.MeshBasicMaterial(properties);
        } else if (type === 'dashedLine') {
            material = new THREE.LineDashedMaterial(properties);
        } else {
            throw new Error(`Jenis material karakter tidak didukung: ${type}`);
        }
        if (materialName) materialCache.set(materialName, material);
        return material;
    }

    function applyTransform(THREE, object, definition, config) {
        const position = resolveValue(definition.position, config);
        if (position) object.position.fromArray(position);
        const rotation = resolveValue(definition.rotation, config);
        if (rotation) object.rotation.set(...rotation);
        const rotationDegrees = resolveValue(definition.rotationDegrees, config);
        if (rotationDegrees) {
            object.rotation.set(...rotationDegrees.map(THREE.MathUtils.degToRad));
        }
        const scale = resolveValue(definition.scale, config);
        if (typeof scale === 'number') object.scale.setScalar(scale);
        else if (scale) object.scale.fromArray(scale);
    }

    function buildNode(
        THREE,
        style,
        definition,
        config,
        references,
        materials,
        materialCache,
        textureCache
    ) {
        let object;
        if (definition.type === 'group') {
            object = new THREE.Group();
            for (const child of definition.children || []) {
                object.add(buildNode(
                    THREE,
                    style,
                    child,
                    config,
                    references,
                    materials,
                    materialCache,
                    textureCache
                ));
            }
        } else if (definition.type === 'mesh') {
            object = new THREE.Mesh(
                createGeometry(THREE, definition.geometry, config),
                createMaterial(
                    THREE,
                    style,
                    definition.material,
                    config,
                    materials,
                    materialCache,
                    textureCache
                )
            );
            if (definition.outline) {
                const outline = resolveValue(definition.outline, config);
                if (typeof outline === 'number' || Array.isArray(outline)) {
                    style.addOutline(
                        object,
                        Array.isArray(outline) ? new THREE.Vector3(...outline) : outline
                    );
                } else {
                    const outlineScale = Array.isArray(outline.scale)
                        ? new THREE.Vector3(...outline.scale)
                        : outline.scale;
                    style.addOutline(object, outlineScale, outline.color, outline.minScale);
                }
            }
        } else if (definition.type === 'line') {
            const points = resolveValue(definition.geometry.points, config)
                .map(point => new THREE.Vector3(...point));
            object = new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(points),
                createMaterial(
                    THREE,
                    style,
                    definition.material,
                    config,
                    materials,
                    materialCache,
                    textureCache
                )
            );
            object.computeLineDistances();
        } else {
            throw new Error(`Jenis node karakter tidak didukung: ${definition.type}`);
        }

        object.name = definition.name || definition.id || '';
        applyTransform(THREE, object, definition, config);
        if (definition.id) {
            if (references.has(definition.id)) {
                throw new Error(`ID node karakter duplikat: ${definition.id}`);
            }
            references.set(definition.id, object);
        }
        return object;
    }

    function build(THREE, style, definition, config = {}, materials = {}) {
        if (!definition || definition.type !== 'group') {
            throw new TypeError('Root definisi karakter harus berupa group.');
        }
        const references = new Map();
        const object = buildNode(
            THREE,
            style,
            definition,
            config,
            references,
            materials,
            new Map(),
            new Map()
        );
        return { object, references };
    }

    global.CharacterJsonModel = { build };
})(window);
