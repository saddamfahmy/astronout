        import * as THREE from 'three';
        import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
        import { TransformControls } from 'three/addons/controls/TransformControls.js';
        import { getProject, types, studio } from './theatre.bundle.js';
        import defaultTheatreState from './theatre-state.js';

        const celShadedStyle = window.CelShaded.createStyle(THREE, {
            createVisorTexture: false
        });

        studio.initialize();
        studio.ui.hide();

        /**
         * ============================================================================
         * 1. SCENE, CAMERA & RENDERER INITIALIZATION
         * ============================================================================
         */
        const container = document.getElementById('canvas-container');
        const scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(0x211247, 0.0085);

        const camera = new THREE.PerspectiveCamera(
            45,
            window.innerWidth / window.innerHeight,
            0.1,
            500
        );
        camera.position.set(0, 7.2, 17.5);
        scene.add(camera);

        const renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: 'high-performance'
        });
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.NoToneMapping; // Keep vibrant flat/toon explainer colors crisp
        container.appendChild(renderer.domElement);

        // Smooth OrbitControls for mouse & touch navigation
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = false;
        controls.minDistance = 6.0;
        controls.maxDistance = 42;
        controls.maxPolarAngle = Math.PI * 0.88;
        controls.autoRotate = false;
        controls.enabled = false;

        const transformControls = new TransformControls(camera, renderer.domElement);
        transformControls.setMode('translate');
        transformControls.size = 0.85;
        scene.add(transformControls.getHelper());

        const selectionHighlight = new THREE.Box3Helper(new THREE.Box3(), 0x7dd3fc);
        selectionHighlight.material.depthTest = false;
        selectionHighlight.material.fog = false;
        selectionHighlight.renderOrder = 1000;
        selectionHighlight.visible = false;
        scene.add(selectionHighlight);

        /**
         * ============================================================================
         * 2. PROCEDURAL TEXTURES & TOON GRADIENT MAP
         * ============================================================================
         */
        /**
         * Generates a crisp, flat-vector style Earth texture with a uniform ocean color,
         * smooth rounded continents (no sharp triangles or stray green dots), and polar caps.
         */
        function createEarthTexture(config) {
            const canvas = document.createElement('canvas');
            [canvas.width, canvas.height] = config.textureSize;
            const ctx = canvas.getContext('2d');

            // 1. Uniform vibrant ocean base (single consistent color across the globe)
            ctx.fillStyle = config.oceanColor;
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            // Helper to draw smooth, organic rounded continents using Chaikin's corner-cutting algorithm
            // so there are zero sharp triangles or stray green dots
            function drawSmoothContinent(points, fillColor, shadowColor) {
                let smoothPts = points.map(p => [...p]);
                for (let iter = 0; iter < config.textureStyle.contourSmoothingIterations; iter++) {
                    const nextPts = [];
                    for (let i = 0; i < smoothPts.length; i++) {
                        const p0 = smoothPts[i];
                        const p1 = smoothPts[(i + 1) % smoothPts.length];
                        nextPts.push([0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]]);
                        nextPts.push([0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]]);
                    }
                    smoothPts = nextPts;
                }

                function tracePath(offsetY = 0) {
                    ctx.beginPath();
                    smoothPts.forEach((pt, idx) => {
                        if (idx === 0) ctx.moveTo(pt[0], pt[1] + offsetY);
                        else ctx.lineTo(pt[0], pt[1] + offsetY);
                    });
                    ctx.closePath();
                }

                ctx.fillStyle = shadowColor;
                tracePath(config.textureStyle.continentShadowOffsetY);
                ctx.fill();

                ctx.fillStyle = fillColor;
                tracePath(0);
                ctx.fill();

                ctx.strokeStyle = config.textureStyle.continentOutlineColor;
                ctx.lineWidth = config.textureStyle.continentOutlineWidth;
                ctx.stroke();
            }

            config.continents.forEach(continent => {
                drawSmoothContinent(
                    continent.points,
                    config.continentPalette[continent.paletteIndex],
                    continent.shadowColor
                );
            });

            const polarCaps = config.textureStyle.polarCaps;
            ctx.fillStyle = polarCaps.color;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(canvas.width, 0);
            ctx.lineTo(canvas.width, polarCaps.height);
            for (let x = canvas.width; x >= 0; x -= polarCaps.waveStep) {
                const wave = Math.sin((x / canvas.width) * Math.PI * polarCaps.waveCycles) *
                    polarCaps.waveAmplitude;
                ctx.lineTo(x, polarCaps.height + polarCaps.topWaveOffset + wave);
            }
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = polarCaps.outlineColor;
            ctx.lineWidth = polarCaps.outlineWidth;
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(0, canvas.height);
            ctx.lineTo(canvas.width, canvas.height);
            ctx.lineTo(canvas.width, canvas.height - polarCaps.height);
            for (let x = canvas.width; x >= 0; x -= polarCaps.waveStep) {
                const wave = Math.cos((x / canvas.width) * Math.PI * polarCaps.waveCycles) *
                    polarCaps.waveAmplitude;
                ctx.lineTo(
                    x,
                    canvas.height - polarCaps.height + polarCaps.bottomWaveOffset + wave
                );
            }
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = polarCaps.outlineColor;
            ctx.lineWidth = polarCaps.outlineWidth;
            ctx.stroke();

            const tex = new THREE.CanvasTexture(canvas);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
            return tex;
        }

        /**
         * Generates a crisp solar-panel grid texture for the artificial satellite's wings.
         */
        function createSolarPanelTexture(config) {
            const textureConfig = config.solarPanelTexture;
            const canvas = document.createElement('canvas');
            [canvas.width, canvas.height] = textureConfig.size;
            const ctx = canvas.getContext('2d');

            ctx.fillStyle = textureConfig.baseColor;
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            ctx.fillStyle = textureConfig.highlightColor;
            ctx.beginPath();
            textureConfig.highlightPolygon.forEach(([x, y], index) => {
                if (index === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            });
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = textureConfig.gridColor;
            ctx.lineWidth = textureConfig.gridLineWidth;
            for (let c = 1; c < textureConfig.gridColumns; c++) {
                const x = (c / textureConfig.gridColumns) * canvas.width;
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, canvas.height);
                ctx.stroke();
            }
            for (let r = 1; r < textureConfig.gridRows; r++) {
                const y = (r / textureConfig.gridRows) * canvas.height;
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(canvas.width, y);
                ctx.stroke();
            }

            ctx.strokeStyle = textureConfig.frameColor;
            ctx.lineWidth = textureConfig.frameLineWidth;
            const inset = textureConfig.frameInset;
            ctx.strokeRect(inset, inset, canvas.width - inset * 2, canvas.height - inset * 2);

            const tex = new THREE.CanvasTexture(canvas);
            tex.colorSpace = THREE.SRGBColorSpace;
            return tex;
        }

        /**
         * Generates a soft 4-point sparkle star sprite texture for cosmic background stars.
         */
        function createSparkleTexture() {
            const canvas = document.createElement('canvas');
            canvas.width = 128;
            canvas.height = 128;
            const ctx = canvas.getContext('2d');
            const c = 64;

            const grad = ctx.createRadialGradient(c, c, 2, c, c, 54);
            grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
            grad.addColorStop(0.35, 'rgba(200, 225, 255, 0.45)');
            grad.addColorStop(1, 'rgba(200, 225, 255, 0)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 128, 128);

            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.moveTo(c, 10);
            ctx.quadraticCurveTo(c, c, 118, c);
            ctx.quadraticCurveTo(c, c, c, 118);
            ctx.quadraticCurveTo(c, c, 10, c);
            ctx.quadraticCurveTo(c, c, c, 10);
            ctx.closePath();
            ctx.fill();

            const tex = new THREE.CanvasTexture(canvas);
            tex.colorSpace = THREE.SRGBColorSpace;
            return tex;
        }

        async function loadObjectDefinition(fileName, expectedId, expectedBuilder) {
            const response = await fetch(new URL(`./objects/${fileName}.json`, import.meta.url));
            if (!response.ok) {
                throw new Error(`Gagal memuat definisi objek ${fileName}: HTTP ${response.status}`);
            }

            const definition = await response.json();
            if (definition.version !== 1 ||
                definition.id !== expectedId ||
                definition.builder !== expectedBuilder ||
                (!(definition.config && typeof definition.config === 'object' &&
                    !Array.isArray(definition.config)) &&
                    !(definition.materials && typeof definition.materials === 'object' &&
                        !Array.isArray(definition.materials))) ||
                !definition.model ||
                typeof definition.model !== 'object' ||
                Array.isArray(definition.model)) {
                throw new Error(`Definisi objek ${fileName} tidak valid.`);
            }
            return definition;
        }

        const [
            earthDefinition,
            cloudsDefinition,
            satelliteDefinition,
            moonDefinition,
            astronautDefinition,
            lampDefinition,
            orbitGuidesDefinition
        ] = await Promise.all([
            loadObjectDefinition('earth', 'Earth', 'earth'),
            loadObjectDefinition('clouds', 'Clouds', 'cloud-clusters'),
            loadObjectDefinition('satellite', 'Satellite', 'satellite'),
            loadObjectDefinition('moon', 'Moon', 'moon'),
            loadObjectDefinition('chibi-astronaut', 'ChibiAstronaut', 'chibi-astronaut'),
            loadObjectDefinition('lamp', 'Lamp', 'lamp'),
            loadObjectDefinition('orbit-guides', 'OrbitGuides', 'orbit-guides')
        ]);
        const earthConfig = earthDefinition.config;
        const cloudsConfig = cloudsDefinition.config;
        const satelliteConfig = satelliteDefinition.config;
        const moonConfig = moonDefinition.config;
        const astronautConfig = astronautDefinition.config || {};
        const lampConfig = lampDefinition.config;
        const orbitGuidesConfig = orbitGuidesDefinition.config;
        const objectTextureCache = new Map();

        function resolveModelValue(value, config) {
            if (Array.isArray(value)) {
                return value.map(item => resolveModelValue(item, config));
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
                    (product, item) => product * resolveModelValue(item, config),
                    1
                );
            }
            return Object.fromEntries(
                Object.entries(value).map(([key, item]) => [
                    key,
                    resolveModelValue(item, config)
                ])
            );
        }

        function createModelGeometry(geometryDefinition, config) {
            const args = resolveModelValue(geometryDefinition.args || [], config);
            if (geometryDefinition.type === 'tube') {
                const curve = new THREE.CatmullRomCurve3(
                    geometryDefinition.points.map(point => new THREE.Vector3(...point))
                );
                return new THREE.TubeGeometry(
                    curve,
                    geometryDefinition.tubularSegments,
                    geometryDefinition.radius,
                    geometryDefinition.radialSegments,
                    geometryDefinition.closed
                );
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
            const Geometry = constructors[geometryDefinition.type];
            if (!Geometry) {
                throw new Error(`Jenis geometri model tidak didukung: ${geometryDefinition.type}`);
            }
            return new Geometry(...args);
        }

        function resolveModelTexture(textureDefinition, config) {
            if (!textureDefinition) return null;
            const textureOptions = resolveModelValue(textureDefinition, config);
            const cacheKey = textureOptions.type === 'visor'
                ? `visor:${textureOptions.baseColor}`
                : textureOptions.type;
            if (objectTextureCache.has(cacheKey)) {
                return objectTextureCache.get(cacheKey);
            }

            let texture;
            switch (textureOptions.type) {
                case 'earth':
                    texture = createEarthTexture(config);
                    break;
                case 'solarPanel':
                    texture = createSolarPanelTexture(config);
                    break;
                case 'fabric':
                    texture = celShadedStyle.suitFabricTexture;
                    break;
                case 'visor':
                    texture = celShadedStyle.createVisorTexture({
                        baseColor: textureOptions.baseColor
                    });
                    break;
                default:
                    throw new Error(`Jenis tekstur model tidak didukung: ${textureOptions.type}`);
            }
            objectTextureCache.set(cacheKey, texture);
            return texture;
        }

        function createModelMaterial(materialDefinition, config, materials, materialCache) {
            const materialName = typeof materialDefinition === 'string'
                ? materialDefinition
                : null;
            if (materialName && materialCache.has(materialName)) {
                return materialCache.get(materialName);
            }
            if (materialName) {
                materialDefinition = materials && materials[materialName];
                if (!materialDefinition) {
                    throw new Error(`Material model tidak ditemukan: ${materialName}`);
                }
            }
            const { type, map: mapDefinition, side: sideName, ...rawProperties } =
                materialDefinition;
            const properties = resolveModelValue(rawProperties, config);
            if (mapDefinition) {
                properties.map = resolveModelTexture(
                    typeof mapDefinition === 'string' ? { type: mapDefinition } : mapDefinition,
                    config
                );
            }
            if (sideName) {
                const sides = {
                    back: THREE.BackSide,
                    double: THREE.DoubleSide,
                    front: THREE.FrontSide
                };
                if (!Object.prototype.hasOwnProperty.call(sides, sideName)) {
                    throw new Error(`Sisi material model tidak didukung: ${sideName}`);
                }
                properties.side = sides[sideName];
            }

            if (type === 'toon') {
                const color = properties.color === undefined ? 0xffffff : properties.color;
                delete properties.color;
                const material = celShadedStyle.makeToonMaterial(color, properties);
                if (materialName) materialCache.set(materialName, material);
                return material;
            }
            if (type === 'basic') {
                const material = new THREE.MeshBasicMaterial(properties);
                if (materialName) materialCache.set(materialName, material);
                return material;
            }
            if (type === 'dashedLine') {
                return new THREE.LineDashedMaterial(properties);
            }
            throw new Error(`Jenis material model tidak didukung: ${type}`);
        }

        function applyModelTransform(object, definition, config) {
            const position = resolveModelValue(definition.position, config);
            if (position) object.position.fromArray(position);
            const rotation = resolveModelValue(definition.rotation, config);
            if (rotation) object.rotation.set(...rotation);
            const rotationDegrees = resolveModelValue(definition.rotationDegrees, config);
            if (rotationDegrees) {
                object.rotation.set(
                    ...rotationDegrees.map(THREE.MathUtils.degToRad)
                );
            }
            const scale = resolveModelValue(definition.scale, config);
            if (typeof scale === 'number') object.scale.setScalar(scale);
            else if (scale) object.scale.fromArray(scale);
        }

        function buildJsonModelNode(
            definition,
            config,
            references,
            materials,
            materialCache
        ) {
            let object;
            if (definition.type === 'group') {
                object = new THREE.Group();
                for (const childDefinition of definition.children || []) {
                    object.add(buildJsonModelNode(
                        childDefinition,
                        config,
                        references,
                        materials,
                        materialCache
                    ));
                }
            } else if (definition.type === 'mesh') {
                object = new THREE.Mesh(
                    createModelGeometry(definition.geometry, config),
                    createModelMaterial(
                        definition.material,
                        config,
                        materials,
                        materialCache
                    )
                );
                if (definition.outline) {
                    const outline = resolveModelValue(definition.outline, config);
                    if (typeof outline === 'number' || Array.isArray(outline)) {
                        celShadedStyle.addOutline(
                            object,
                            Array.isArray(outline) ? new THREE.Vector3(...outline) : outline
                        );
                    } else {
                        const outlineScale = Array.isArray(outline.scale)
                            ? new THREE.Vector3(...outline.scale)
                            : outline.scale;
                        celShadedStyle.addOutline(
                            object,
                            outlineScale,
                            outline.color,
                            outline.minScale
                        );
                    }
                }
            } else if (definition.type === 'line') {
                const points = resolveModelValue(definition.geometry.points, config)
                    .map(point => new THREE.Vector3(...point));
                object = new THREE.Line(
                    new THREE.BufferGeometry().setFromPoints(points),
                    createModelMaterial(
                        definition.material,
                        config,
                        materials,
                        materialCache
                    )
                );
                object.computeLineDistances();
            } else {
                throw new Error(`Jenis node model tidak didukung: ${definition.type}`);
            }

            object.name = definition.name || definition.id || '';
            applyModelTransform(object, definition, config);
            if (definition.id) {
                if (references.has(definition.id)) {
                    throw new Error(`ID node model duplikat: ${definition.id}`);
                }
                references.set(definition.id, object);
            }
            return object;
        }

        function buildJsonModel(
            definition,
            config,
            references = new Map(),
            materials = null
        ) {
            const object = buildJsonModelNode(
                definition,
                config,
                references,
                materials,
                new Map()
            );
            return { object, references };
        }

        /**
         * ============================================================================
         * 3. LIGHTING SETUP (Vibrant Edutainment Key, Fill & Rim Lights)
         * ============================================================================
         */
        const ambientLight = new THREE.HemisphereLight(0xb892ff, 0x2d165c, 1.35);
        scene.add(ambientLight);

        const keyLight = new THREE.DirectionalLight(0xfff5e4, lampConfig.defaultIntensity);
        keyLight.position.fromArray(lampConfig.defaultPosition);
        scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.7);
        rimLight.position.set(-18, 8, -14);
        scene.add(rimLight);

        const bottomRimLight = new THREE.DirectionalLight(0xff5e9c, 1.1);
        bottomRimLight.position.set(0, -16, -8);
        scene.add(bottomRimLight);

        /**
         * ============================================================================
         * 4. COSMIC PURPLE-INDIGO SKY DOME & TWINKLING 4-POINT STARS
         * ============================================================================
         */
        function createCosmicBackground() {
            const skyGeo = new THREE.SphereGeometry(160, 32, 32);
            const skyMat = new THREE.ShaderMaterial({
                side: THREE.BackSide,
                depthWrite: false,
                uniforms: {
                    topColor: { value: new THREE.Color(0x1b0e3d) },
                    midColor: { value: new THREE.Color(0x351a6e) },
                    bottomColor: { value: new THREE.Color(0x160b33) }
                },
                vertexShader: `
                    varying vec3 vWorldPosition;
                    void main() {
                        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
                        vWorldPosition = worldPosition.xyz;
                        gl_Position = projectionMatrix * viewMatrix * worldPosition;
                    }
                `,
                fragmentShader: `
                    uniform vec3 topColor;
                    uniform vec3 midColor;
                    uniform vec3 bottomColor;
                    varying vec3 vWorldPosition;
                    void main() {
                        float h = normalize(vWorldPosition).y;
                        vec3 col = mix(midColor, topColor, smoothstep(0.0, 0.75, h));
                        col = mix(col, bottomColor, smoothstep(0.0, -0.75, h));
                        gl_FragColor = vec4(col, 1.0);
                    }
                `
            });
            const skyDome = new THREE.Mesh(skyGeo, skyMat);
            scene.add(skyDome);

            const starCount = 750;
            const starGeo = new THREE.BufferGeometry();
            const starPositions = new Float32Array(starCount * 3);
            const starColors = new Float32Array(starCount * 3);

            const palette = [
                new THREE.Color(0xffffff),
                new THREE.Color(0x93c5fd),
                new THREE.Color(0xf9a8d4),
                new THREE.Color(0xfde047)
            ];

            for (let i = 0; i < starCount; i++) {
                const r = 55 + Math.random() * 85;
                const theta = Math.random() * Math.PI * 2;
                const phi = Math.acos(2 * Math.random() - 1);

                starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
                starPositions[i * 3 + 1] = r * Math.cos(phi);
                starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

                const c = palette[Math.floor(Math.random() * palette.length)];
                starColors[i * 3] = c.r;
                starColors[i * 3 + 1] = c.g;
                starColors[i * 3 + 2] = c.b;
            }

            starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
            starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));

            const starMat = new THREE.PointsMaterial({
                size: 0.65,
                vertexColors: true,
                transparent: true,
                opacity: 0.85
            });
            const starField = new THREE.Points(starGeo, starMat);
            scene.add(starField);

            const sparkleTex = createSparkleTexture();
            const sparkles = [];
            for (let i = 0; i < 42; i++) {
                const mat = new THREE.SpriteMaterial({
                    map: sparkleTex,
                    color: i % 3 === 0 ? 0xffd147 : (i % 2 === 0 ? 0x7dd3fc : 0xffffff),
                    transparent: true,
                    opacity: 0.9,
                    blending: THREE.AdditiveBlending
                });
                const sprite = new THREE.Sprite(mat);
                const dist = 32 + Math.random() * 55;
                const angle = Math.random() * Math.PI * 2;
                const y = (Math.random() - 0.5) * 48;
                sprite.position.set(Math.cos(angle) * dist, y, Math.sin(angle) * dist);
                const baseScale = 1.1 + Math.random() * 1.6;
                sprite.scale.set(baseScale, baseScale, 1);
                sprite.userData = {
                    baseScale,
                    phase: Math.random() * Math.PI * 2,
                    speed: 1.5 + Math.random() * 2.2
                };
                scene.add(sprite);
                sparkles.push(sprite);
            }

            return sparkles;
        }

        const sparkleSprites = createCosmicBackground();
        const starClock = new THREE.Clock();

        /**
         * ============================================================================
         * 5. HELPER: CLEAN BLACK CARTOON OUTLINE & DOTTED ORBIT BUILDER
         * ============================================================================
         */
        /**
         * ============================================================================
         * 5B. 3D CEL-SHADED LAMP MARKER (VISUAL ANCHOR FOR KEY LIGHT & BEAM)
         * ============================================================================
         */
        function createInteractiveLampMarker() {
            const { object: lampGroup, references } = buildJsonModel(
                lampDefinition.model,
                lampConfig
            );
            lampGroup.position.copy(keyLight.position);
            lampGroup.lookAt(0, 0, 0);
            scene.add(lampGroup);

            return {
                group: lampGroup,
                rotationGroup: references.get('rotationGroup'),
                hoodMesh: references.get('hood'),
                bulbMesh: references.get('bulb'),
                beamMat: references.get('beam').material,
                guideLine: references.get('guideLine')
            };
        }

        const lampMarker = createInteractiveLampMarker();

        const orbitLinesGroup = new THREE.Group();
        scene.add(orbitLinesGroup);

        function createDottedOrbit(radius, tiltX, tiltZ, accentColor) {
            const points = [];
            const segments = orbitGuidesConfig.segments;
            const euler = new THREE.Euler(tiltX, 0, tiltZ, 'XYZ');

            for (let i = 0; i <= segments; i++) {
                const theta = (i / segments) * Math.PI * 2;
                const pt = new THREE.Vector3(
                    Math.cos(theta) * radius,
                    0,
                    Math.sin(theta) * radius
                ).applyEuler(euler);
                points.push(pt);
            }

            const geometry = new THREE.BufferGeometry().setFromPoints(points);
            const material = new THREE.LineDashedMaterial({
                color: accentColor,
                dashSize: orbitGuidesConfig.dashSize,
                gapSize: orbitGuidesConfig.gapSize,
                transparent: true,
                opacity: orbitGuidesConfig.opacity
            });
            const line = new THREE.Line(geometry, material);
            line.computeLineDistances();
            orbitLinesGroup.add(line);
            return line;
        }

        /**
         * ============================================================================
         * 6. FOCAL POINT: STYLIZED PLANET EARTH, FLUFFY 3D CLOUDS & ATMOSPHERE GLOW
         * ============================================================================
         */
        const earthModel = buildJsonModel(earthDefinition.model, earthConfig);
        const earthGroup = earthModel.object;
        const earthMesh = earthModel.references.get('earthSurface');
        const cloudGroup = earthModel.references.get('cloudGroup');
        scene.add(earthGroup);
        const earthRadius = earthConfig.radius;
        function createCloudClusters() {
            const cloudModel = cloudsDefinition.model;
            const cloudMat = createModelMaterial(cloudModel.puffMaterial, cloudsConfig);
            const puffOutline = resolveModelValue(cloudModel.puffOutline, cloudsConfig);
            const puffGeometry = cloudModel.puffGeometry;
            cloudsConfig.clusters.forEach(clusterConfig => {
                const cluster = new THREE.Group();
                cloudsConfig.puffs.forEach(puff => {
                    const puffMesh = new THREE.Mesh(
                        createModelGeometry({
                            type: puffGeometry.type,
                            args: [puff.radius, puffGeometry.widthSegments, puffGeometry.heightSegments]
                        }, cloudsConfig),
                        cloudMat
                    );
                    puffMesh.position.set(puff.x, puff.y, puff.z);
                    celShadedStyle.addOutline(
                        puffMesh,
                        puffOutline.scale,
                        puffOutline.color,
                        puffOutline.minScale
                    );
                    cluster.add(puffMesh);
                });

                const phi = THREE.MathUtils.degToRad(90 - clusterConfig.latitude);
                const theta = THREE.MathUtils.degToRad(clusterConfig.longitude);
                const radius = earthRadius + cloudsConfig.radiusOffset;
                const position = new THREE.Vector3(
                    radius * Math.sin(phi) * Math.cos(theta),
                    radius * Math.cos(phi),
                    radius * Math.sin(phi) * Math.sin(theta)
                );
                cluster.position.copy(position);
                cluster.lookAt(position.clone().multiplyScalar(2));
                cluster.scale.setScalar(clusterConfig.scale);
                cloudGroup.add(cluster);
            });
        }
        createCloudClusters();

        /**
         * ============================================================================
         * 7. NEARBY STYLIZED ARTIFICIAL SATELLITE (LOW EARTH ORBIT)
         * ============================================================================
         */
        createDottedOrbit(
            satelliteConfig.orbit.radius,
            THREE.MathUtils.degToRad(satelliteConfig.orbit.tiltXDegrees),
            THREE.MathUtils.degToRad(satelliteConfig.orbit.tiltZDegrees),
            satelliteConfig.orbit.color
        );

        function createStylizedSatellite() {
            const { object: group, references } = buildJsonModel(
                satelliteDefinition.model,
                satelliteConfig
            );
            scene.add(group);
            return {
                group,
                beacon: references.get('beacon'),
                pulseRing: references.get('pulseRing')
            };
        }

        const satelliteObj = createStylizedSatellite();

        /**
         * ============================================================================
         * 8. NEARBY STYLIZED MOON (CLOSER LUNAR ORBIT & DETAILED CARTOON CRATERS)
         * ============================================================================
         */
        createDottedOrbit(
            moonConfig.orbit.radius,
            THREE.MathUtils.degToRad(moonConfig.orbit.tiltXDegrees),
            THREE.MathUtils.degToRad(moonConfig.orbit.tiltZDegrees),
            moonConfig.orbit.color
        );

        function createStylizedMoon() {
            const model = moonDefinition.model;
            const moonGroup = new THREE.Group();
            moonGroup.name = 'Moon';
            const references = new Map();
            const surface = buildJsonModelNode({
                ...model.surface,
                type: 'mesh',
                id: 'moonSurface'
            }, moonConfig, references);
            moonGroup.add(surface);

            moonConfig.craters.forEach(crater => {
                const direction = new THREE.Vector3(...crater.direction).normalize();
                const craterUnit = new THREE.Group();
                const rimDefinition = model.craters.rim;
                const rim = buildJsonModelNode({
                    ...rimDefinition,
                    type: 'mesh',
                    geometry: {
                        type: rimDefinition.geometry.type,
                        args: [
                            crater.size * rimDefinition.geometry.radiusFactor,
                            crater.size * rimDefinition.geometry.tubeFactor,
                            rimDefinition.geometry.radialSegments,
                            rimDefinition.geometry.tubularSegments
                        ]
                    }
                }, moonConfig, references);
                craterUnit.add(rim);

                const bowlDefinition = model.craters.bowl;
                const bowl = buildJsonModelNode({
                    ...bowlDefinition,
                    type: 'mesh',
                    geometry: {
                        type: bowlDefinition.geometry.type,
                        args: [
                            crater.size * bowlDefinition.geometry.topRadiusFactor,
                            crater.size * bowlDefinition.geometry.bottomRadiusFactor,
                            bowlDefinition.geometry.height,
                            bowlDefinition.geometry.radialSegments
                        ]
                    }
                }, moonConfig, references);
                craterUnit.add(bowl);

                craterUnit.position.copy(direction).multiplyScalar(
                    moonConfig.radius * model.craters.surfaceOffset
                );
                craterUnit.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
                moonGroup.add(craterUnit);
            });

            scene.add(moonGroup);
            return moonGroup;
        }

        const moonMesh = createStylizedMoon();

        /**
         * ============================================================================
         * 8B. CUTE & COOL STYLIZED ASTRONAUT FLOATING FREELY NEARBY
         * ============================================================================
         */
        const astronautBasePos = new THREE.Vector3().fromArray(
            astronautConfig.basePosition || [4.35, 1.35, 2.25]
        );

        function createCuteCoolAstronaut() {
            const { object: group, references } = buildJsonModel(
                astronautDefinition.model,
                astronautConfig,
                new Map(),
                astronautDefinition.materials
            );
            if (!astronautDefinition.model.position) group.position.copy(astronautBasePos);
            if (!astronautDefinition.model.scale) group.scale.setScalar(0.5);
            scene.add(group);
            return {
                group,
                headGroup: references.get('headGroup'),
                leftArmGroup: references.get('leftArmGroup'),
                rightArmGroup: references.get('rightArmGroup'),
                leftLegGroup: references.get('leftLegGroup'),
                rightLegGroup: references.get('rightLegGroup')
            };
        }

        const astronautObj = createCuteCoolAstronaut();

        /**
         * ============================================================================
         * 8C. THEATRE.JS INTEGRATION & TIMELINE KEYFRAMED OBJECTS
         * ============================================================================
         */
        const sequenceState = defaultTheatreState.sheetsById.Scene.sequence;
        const theatreProject = getProject('Cosmic Edutainment 3D', { state: defaultTheatreState });
        const theatreSheet = theatreProject.sheet('Scene');

        const cameraTheatre = theatreSheet.object('Camera', {
            position: types.compound({
                x: types.number(0, { range: [-20, 20] }),
                y: types.number(7.2, { range: [-20, 20] }),
                z: types.number(17.5, { range: [-20, 20] })
            }),
            target: types.compound({
                x: types.number(0, { range: [-20, 20] }),
                y: types.number(0, { range: [-20, 20] }),
                z: types.number(0, { range: [-20, 20] })
            })
        });
        cameraTheatre.onValuesChange(({ position, target }) => {
            camera.position.set(position.x, position.y, position.z);
            controls.target.set(target.x, target.y, target.z);
        });

        const lampTheatre = theatreSheet.object('Lamp', {
            position: types.compound({
                x: types.number(lampConfig.defaultPosition[0], { range: [-14, 14] }),
                y: types.number(lampConfig.defaultPosition[1], { range: [-12, 12] }),
                z: types.number(lampConfig.defaultPosition[2], { range: [-14, 14] })
            }),
            rotation: types.compound({
                x: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                y: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                z: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] })
            }),
            intensity: types.number(lampConfig.defaultIntensity, { range: [0.2, 4.5] })
        });
        lampTheatre.onValuesChange(({ position, rotation, intensity }) => {
            keyLight.position.set(position.x, position.y, position.z);
            keyLight.intensity = intensity;
            lampMarker.group.position.copy(keyLight.position);
            lampMarker.group.lookAt(0, 0, 0);
            lampMarker.rotationGroup.rotation.set(rotation.x, rotation.y, rotation.z);

            const norm = (intensity - 0.2) / 4.3;
            lampMarker.beamMat.opacity = 0.05 + norm * 0.26;
            document.getElementById('slider-intensity').value = intensity;
            document.getElementById('slider-light-x').value = position.x;
            document.getElementById('slider-light-y').value = position.y;
            document.getElementById('slider-light-z').value = position.z;
            document.getElementById('val-intensity').textContent = intensity.toFixed(1);
            document.getElementById('val-light-x').textContent = position.x.toFixed(1);
            document.getElementById('val-light-y').textContent = position.y.toFixed(1);
            document.getElementById('val-light-z').textContent = position.z.toFixed(1);
        });

        // 1. Earth Object (Rotasi bumi pada poros miringnya)
        const earthTheatre = theatreSheet.object('Earth', {
            position: types.compound({
                x: types.number(0, { range: [-20, 20] }),
                y: types.number(0, { range: [-20, 20] }),
                z: types.number(0, { range: [-20, 20] })
            }),
            rotation: types.compound({
                x: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                y: types.number(0, { range: [-Math.PI * 4, Math.PI * 4] }),
                z: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] })
            })
        });
        earthTheatre.onValuesChange(({ position, rotation }) => {
            earthGroup.position.set(position.x, position.y, position.z);
            earthMesh.rotation.set(rotation.x, rotation.y, rotation.z);
        });

        // 2. Clouds Object (Pergerakan dan hanyutan awan kartun)
        const cloudsTheatre = theatreSheet.object('Clouds', {
            position: types.compound({
                x: types.number(0, { range: [-20, 20] }),
                y: types.number(0, { range: [-20, 20] }),
                z: types.number(0, { range: [-20, 20] })
            }),
            rotation: types.compound({
                x: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                y: types.number(0, { range: [-Math.PI * 4, Math.PI * 4] }),
                z: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] })
            })
        });
        cloudsTheatre.onValuesChange(({ position, rotation }) => {
            cloudGroup.position.set(position.x, position.y, position.z);
            cloudGroup.rotation.set(rotation.x, rotation.y, rotation.z);
        });

        // 3. Satellite Object (Orbit miring satelit LEO di sekeliling bumi)
        const satelliteTheatre = theatreSheet.object('Satellite', {
            position: types.compound({
                x: types.number(0, { range: [-15, 15] }),
                y: types.number(0, { range: [-15, 15] }),
                z: types.number(0, { range: [-15, 15] })
            }),
            rotation: types.compound({
                x: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                y: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                z: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] })
            })
        });
        satelliteTheatre.onValuesChange(({ position, rotation }) => {
            satelliteObj.group.position.set(position.x, position.y, position.z);
            satelliteObj.group.rotation.set(rotation.x, rotation.y, rotation.z);
        });

        // 4. Moon Object (Orbit lunar dekat dengan rotasi terkunci / tidal lock)
        const moonTheatre = theatreSheet.object('Moon', {
            position: types.compound({
                x: types.number(0, { range: [-20, 20] }),
                y: types.number(0, { range: [-20, 20] }),
                z: types.number(0, { range: [-20, 20] })
            }),
            rotation: types.compound({
                x: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                y: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                z: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] })
            })
        });
        moonTheatre.onValuesChange(({ position, rotation }) => {
            moonMesh.position.set(position.x, position.y, position.z);
            moonMesh.rotation.set(rotation.x, rotation.y, rotation.z);
        });

        // 5. Astronaut Object (Astronot Chibi melayang di gravitasi nol & animasi anggota badan)
        const astronautTheatre = theatreSheet.object('Astronaut', {
            position: types.compound({
                x: types.number(astronautBasePos.x, { range: [-15, 15] }),
                y: types.number(astronautBasePos.y, { range: [-15, 15] }),
                z: types.number(astronautBasePos.z, { range: [-15, 15] })
            }),
            rotation: types.compound({
                x: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                y: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                z: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] })
            }),
            headRotationY: types.number(0, { range: [-1, 1] }),
            leftArmZ: types.number(0, { range: [-1.5, 1.5] }),
            rightArmZ: types.number(0, { range: [-1.5, 1.5] }),
            leftLegX: types.number(0.25, { range: [-1.5, 1.5] }),
            rightLegX: types.number(-0.35, { range: [-1.5, 1.5] })
        });
        astronautTheatre.onValuesChange((vals) => {
            astronautObj.group.position.set(vals.position.x, vals.position.y, vals.position.z);
            astronautObj.group.rotation.set(vals.rotation.x, vals.rotation.y, vals.rotation.z);
            astronautObj.headGroup.rotation.y = vals.headRotationY;
            astronautObj.leftArmGroup.rotation.z = vals.leftArmZ;
            astronautObj.rightArmGroup.rotation.z = vals.rightArmZ;
            astronautObj.leftLegGroup.rotation.x = vals.leftLegX;
            astronautObj.rightLegGroup.rotation.x = vals.rightLegX;
        });

        // Jalankan timeline sequence Theatre.js secara looping otomatis
        theatreSheet.sequence.play({ iterationCount: Infinity, range: [0, sequenceState.length] });

        // Seleksikan sheet ke Studio agar timeline internal Theatre.js juga langsung aktif
        try {
            studio.setSelection([theatreSheet]);
        } catch (e) {
            console.warn('Theatre Studio selection initialized:', e);
        }

        /**
         * ============================================================================
         * 8D. BOTTOM MASTER TIMELINE STUDIO CONTROLLER
         * ============================================================================
         */
        const SEQUENCE_DURATION = sequenceState.length;
        const FRAME_RATE = sequenceState.subUnitsPerUnit;
        const TOTAL_FRAMES = SEQUENCE_DURATION * FRAME_RATE;
        const togglePlayBtn = document.getElementById('toggle-play-sequence');
        const playIcon = document.getElementById('play-icon');
        const playText = document.getElementById('play-text');
        let isSequencePlaying = true;
        let resumeSequenceAfterScrub = false;
        let wasSequencePlayingBeforeStudio = false;

        const timeDisplay = document.getElementById('time-display');
        const frameDisplay = document.getElementById('frame-display');
        const rulerContainer = document.getElementById('ruler-container');
        const tracksWrapper = document.getElementById('tracks-wrapper');
        const playheadLine = document.getElementById('timeline-playhead-line');
        const playheadHandle = document.getElementById('timeline-playhead-handle');
        const timelineTracksArea = document.getElementById('timeline-tracks-area');
        const toggleTimelineCollapseBtn = document.getElementById('toggle-timeline-collapse');
        let timelineGeometry = null;
        let scrubGeometry = null;
        let pendingScrubTime = null;

        const btnRewind = document.getElementById('btn-timeline-rewind');
        const btnEnd = document.getElementById('btn-timeline-end');
        const btnPrevKf = document.getElementById('btn-timeline-prev-kf');
        const btnNextKf = document.getElementById('btn-timeline-next-kf');

        const keyframeMap = Object.fromEntries(
            Object.entries(defaultTheatreState.sheetsById.Scene.sequence.tracksByObject).map(
                ([objectName, objectTracks]) => [
                    objectName,
                    [...new Set(
                        Object.values(objectTracks.trackData)
                            .flatMap(track => track.keyframes.map(keyframe => keyframe.position))
                    )].sort((a, b) => a - b)
                ]
            )
        );

        const allKeyframeTimes = [...new Set(Object.values(keyframeMap).flat())].sort((a, b) => a - b);

        // 1. Gambar ruler skala detik dan frame
        function buildRuler() {
            rulerContainer.innerHTML = '';
            for (let s = 0; s <= SEQUENCE_DURATION; s++) {
                const pct = (s / SEQUENCE_DURATION) * 100;
                const tick = document.createElement('div');
                tick.className = 'absolute top-0 bottom-0 flex flex-col items-center pointer-events-none';
                tick.style.left = `${pct}%`;
                tick.style.transform = 'translateX(-50%)';

                tick.innerHTML = `
                    <div class="h-2 w-0.5 bg-white/40"></div>
                    <span class="text-[9px] text-indigo-200/80 font-mono select-none">${s}s</span>
                `;
                rulerContainer.appendChild(tick);

                if (s < SEQUENCE_DURATION) {
                    const subTick = document.createElement('div');
                    subTick.className = 'absolute top-0 h-1 w-0.5 bg-white/20 pointer-events-none';
                    subTick.style.left = `${((s + 0.5) / SEQUENCE_DURATION) * 100}%`;
                    rulerContainer.appendChild(subTick);
                }
            }
        }
        buildRuler();

        // 2. Pasang diamond keyframe interaktif pada tiap track lane
        function populateKeyframes() {
            Object.entries(keyframeMap).forEach(([objName, times]) => {
                const lane = document.querySelector(`.track-lane[data-object="${objName}"]`);
                if (!lane) return;
                lane.innerHTML = '';

                times.forEach(t => {
                    const pct = (t / SEQUENCE_DURATION) * 100;
                    const diamond = document.createElement('div');
                    diamond.className = 'keyframe-diamond';
                    diamond.style.left = `${pct}%`;
                    const frame = Math.round(t * FRAME_RATE);
                    diamond.title = `${objName} Keyframe: ${t.toFixed(1)}s (Frame ${frame})`;

                    diamond.addEventListener('click', (e) => {
                        e.stopPropagation();
                        seekTimeline(t);
                    });

                    lane.appendChild(diamond);
                });
            });
        }
        populateKeyframes();

        function measureTimelineGeometry() {
            const sampleLane = document.querySelector('.track-lane');
            if (!sampleLane || !tracksWrapper) return null;

            const laneRect = sampleLane.getBoundingClientRect();
            const wrapperRect = tracksWrapper.getBoundingClientRect();
            timelineGeometry = {
                laneLeft: laneRect.left,
                laneWidth: laneRect.width,
                laneOffsetLeft: laneRect.left - wrapperRect.left
            };
            if (isScrubbing) scrubGeometry = timelineGeometry;
            return timelineGeometry;
        }

        timelineTracksArea.addEventListener('scroll', measureTimelineGeometry);
        window.addEventListener('resize', measureTimelineGeometry);

        const selectableObjects = {
            Camera: { object: camera, theatreObject: cameraTheatre, limits: { x: 20, y: 20, z: 20 } },
            Earth: {
                object: earthGroup, rotationObject: earthMesh, theatreObject: earthTheatre,
                limits: { x: 20, y: 20, z: 20 },
                rotationLimits: { x: Math.PI * 2, y: Math.PI * 4, z: Math.PI * 2 }
            },
            Clouds: {
                object: cloudGroup, rotationObject: cloudGroup, theatreObject: cloudsTheatre,
                limits: { x: 20, y: 20, z: 20 },
                rotationLimits: { x: Math.PI * 2, y: Math.PI * 4, z: Math.PI * 2 }
            },
            Satellite: {
                object: satelliteObj.group, rotationObject: satelliteObj.group, theatreObject: satelliteTheatre,
                limits: { x: 15, y: 15, z: 15 },
                rotationLimits: { x: Math.PI * 2, y: Math.PI * 2, z: Math.PI * 2 }
            },
            Moon: {
                object: moonMesh, rotationObject: moonMesh, theatreObject: moonTheatre,
                limits: { x: 20, y: 20, z: 20 },
                rotationLimits: { x: Math.PI * 2, y: Math.PI * 2, z: Math.PI * 2 }
            },
            Astronaut: {
                object: astronautObj.group, rotationObject: astronautObj.group, theatreObject: astronautTheatre,
                limits: { x: 15, y: 15, z: 15 },
                rotationLimits: { x: Math.PI * 2, y: Math.PI * 2, z: Math.PI * 2 }
            },
            Lamp: {
                object: lampMarker.group,
                rotationObject: lampMarker.rotationGroup,
                highlightObjects: [lampMarker.hoodMesh, lampMarker.bulbMesh],
                theatreObject: lampTheatre,
                limits: { x: 14, y: 12, z: 14 },
                rotationLimits: { x: Math.PI * 2, y: Math.PI * 2, z: Math.PI * 2 }
            }
        };
        const selectableRoots = Object.values(selectableObjects)
            .filter(entry => entry.object !== camera)
            .map(entry => entry.object);
        const objectNameByRoot = new Map(
            Object.entries(selectableObjects).map(([name, entry]) => [entry.object, name])
        );

        document.querySelectorAll('.track-row').forEach(row => {
            row.addEventListener('click', () => selectTimelineObject(row.dataset.object));
        });

        document.getElementById('btn-select-lamp-track').addEventListener('click', () => {
            document.querySelector('.track-row[data-object="Lamp"]').click();
            if (studio.ui.isHidden) toggleTheatreStudioBtn.click();
        });

        // 4. Update posisi playhead dan label waktu
        function updatePlayheadUI(time, geometry = timelineGeometry) {
            const clamped = Math.max(0, Math.min(SEQUENCE_DURATION, time));
            const pct = (clamped / SEQUENCE_DURATION);

            const layout = geometry || measureTimelineGeometry();
            if (layout && rulerContainer && tracksWrapper) {
                const playheadX = layout.laneOffsetLeft + (pct * layout.laneWidth);
                playheadLine.style.left = `${playheadX}px`;
            }

            const frame = Math.round(clamped * FRAME_RATE);
            const secStr = clamped < 10 ? `0${clamped.toFixed(2)}` : clamped.toFixed(2);
            timeDisplay.textContent = `${secStr}s / ${SEQUENCE_DURATION.toFixed(2)}s`;
            if (frameDisplay) {
                frameDisplay.textContent = `FR ${frame} / ${TOTAL_FRAMES}`;
            }
            updateCameraPresetFromTime(clamped);
        }

        // 5. Seek / Scrubbing
        let isScrubbing = false;

        function seekTimeline(time) {
            const clamped = Math.max(0, Math.min(SEQUENCE_DURATION, time));
            theatreSheet.sequence.position = clamped;
            updatePlayheadUI(clamped);
        }

        function applyPendingScrub() {
            if (pendingScrubTime === null) return;
            theatreSheet.sequence.position = pendingScrubTime;
            pendingScrubTime = null;
        }

        function setSequencePlaying(playing) {
            if (playing === isSequencePlaying) return;

            if (playing) {
                theatreSheet.sequence.play({ iterationCount: Infinity, range: [0, SEQUENCE_DURATION] });
                controls.enabled = false;
                playIcon.textContent = '⏸';
                playText.textContent = 'Pause';
                togglePlayBtn.classList.remove('bg-white/10', 'text-indigo-200', 'border-white/20');
                togglePlayBtn.classList.add('bg-[#10b981]/20', 'text-[#6ee7b7]', 'border-[#10b981]/40');
            } else {
                theatreSheet.sequence.pause();
                controls.enabled = true;
                playIcon.textContent = '▶';
                playText.textContent = 'Play';
                togglePlayBtn.classList.remove('bg-[#10b981]/20', 'text-[#6ee7b7]', 'border-[#10b981]/40');
                togglePlayBtn.classList.add('bg-white/10', 'text-indigo-200', 'border-white/20');
            }

            isSequencePlaying = playing;
        }

        const transformToolbar = document.getElementById('transform-toolbar');
        const transformPositionInputs = {
            x: document.getElementById('transform-x'),
            y: document.getElementById('transform-y'),
            z: document.getElementById('transform-z')
        };
        const transformRotationInputs = {
            x: document.getElementById('transform-rotation-x'),
            y: document.getElementById('transform-rotation-y'),
            z: document.getElementById('transform-rotation-z')
        };
        const transformPositionFields = document.getElementById('transform-position-fields');
        const transformRotationFields = document.getElementById('transform-rotation-fields');
        const transformMoveModeButton = document.getElementById('transform-move-mode');
        const transformRotateModeButton = document.getElementById('transform-rotate-mode');
        const transformUndoButton = document.getElementById('transform-undo');
        const transformRedoButton = document.getElementById('transform-redo');
        const transformSpaceButton = document.getElementById('transform-space');
        const transformSnapInput = document.getElementById('transform-snap');
        const transformSnapLabel = document.getElementById('transform-snap-label');
        const isMacOS = navigator.platform.toUpperCase().includes('MAC');
        let selectedObjectName = null;
        let transformMode = 'translate';
        let transformScrub = null;
        let wasSequencePlayingBeforeTransform = false;

        function updateTransformInputs() {
            if (!selectedObjectName) return;
            const entry = selectableObjects[selectedObjectName];
            Object.entries(transformPositionInputs).forEach(([axis, input]) => {
                if (document.activeElement !== input) input.value = entry.object.position[axis].toFixed(2);
            });
            if (!entry.rotationObject) return;
            Object.entries(transformRotationInputs).forEach(([axis, input]) => {
                if (document.activeElement !== input) {
                    input.value = THREE.MathUtils.radToDeg(entry.rotationObject.rotation[axis]).toFixed(1);
                }
            });
        }

        function setTransformMode(mode) {
            const entry = selectedObjectName && selectableObjects[selectedObjectName];
            if (!entry || (mode === 'rotate' && !entry.rotationObject)) return;

            transformMode = mode;
            const rotating = mode === 'rotate';
            transformControls.setMode(mode);
            transformControls.attach(rotating ? entry.rotationObject : entry.object);
            transformPositionFields.classList.toggle('hidden', rotating);
            transformRotationFields.classList.toggle('hidden', !rotating);
            const activeButton = rotating ? transformRotateModeButton : transformMoveModeButton;
            const inactiveButton = rotating ? transformMoveModeButton : transformRotateModeButton;
            activeButton.classList.remove('bg-white/10', 'border-white/15');
            activeButton.classList.add('bg-[#38bdf8]/25', 'text-[#7dd3fc]', 'border-[#38bdf8]/50');
            inactiveButton.classList.remove('bg-[#38bdf8]/25', 'text-[#7dd3fc]', 'border-[#38bdf8]/50');
            inactiveButton.classList.add('bg-white/10', 'border-white/15');
            transformSnapLabel.textContent = rotating ? 'Snap 15°' : 'Snap 0.25';
            if (transformSnapInput.checked) {
                transformControls.setTranslationSnap(rotating ? null : 0.25);
                transformControls.setRotationSnap(rotating ? THREE.MathUtils.degToRad(15) : null);
            } else {
                transformControls.setTranslationSnap(null);
                transformControls.setRotationSnap(null);
            }
            updateTransformInputs();
        }

        function updateSelectionHighlight() {
            if (!selectedObjectName || selectableObjects[selectedObjectName].object === camera) {
                selectionHighlight.visible = false;
                return;
            }

            const entry = selectableObjects[selectedObjectName];
            const highlightObjects = entry.highlightObjects || [entry.object];
            selectionHighlight.box.makeEmpty();
            const bounds = new THREE.Box3();
            highlightObjects.forEach(object => {
                selectionHighlight.box.union(bounds.setFromObject(object));
            });
            selectionHighlight.visible = true;
        }

        function selectTimelineObject(objectName) {
            const entry = selectableObjects[objectName];
            if (!entry) return;

            selectedObjectName = objectName;
            document.getElementById('transform-selection-name').textContent = objectName;
            transformToolbar.classList.remove('hidden');
            document.querySelectorAll('.track-row').forEach(row => {
                row.classList.toggle('track-row-selected', row.dataset.object === objectName);
            });

            transformRotateModeButton.disabled = !entry.rotationObject;
            transformRotateModeButton.title = entry.rotationObject
                ? 'Putar objek pada sumbu X, Y, dan Z'
                : 'Rotasi tidak tersedia untuk track ini';
            transformRotateModeButton.classList.toggle('opacity-40', !entry.rotationObject);
            transformRotateModeButton.classList.toggle('cursor-not-allowed', !entry.rotationObject);
            setTransformMode('translate');
            updateSelectionHighlight();
            updateTransformInputs();

            const row = document.querySelector(`.track-row[data-object="${objectName}"]`);
            if (row) {
                if (isTimelineCollapsed) {
                    isTimelineCollapsed = false;
                    timelineTracksArea.classList.remove('hidden');
                    toggleTimelineCollapseBtn.textContent = '▼';
                }
                const areaRect = timelineTracksArea.getBoundingClientRect();
                const rowRect = row.getBoundingClientRect();
                timelineTracksArea.scrollTop += rowRect.top + rowRect.height / 2 -
                    (areaRect.top + timelineTracksArea.clientHeight / 2);
                measureTimelineGeometry();
            }

            try {
                studio.setSelection([theatreSheet, entry.theatreObject]);
            } catch (error) {
                console.warn(`Could not select the ${objectName} Theatre track:`, error);
            }
        }

        function registerSelectedKeyframe() {
            if (!selectedObjectName) return;
            const time = theatreSheet.sequence.position;
            const times = keyframeMap[selectedObjectName] || (keyframeMap[selectedObjectName] = []);
            if (!times.some(existing => Math.abs(existing - time) < 0.0001)) {
                times.push(time);
                times.sort((a, b) => a - b);
                populateKeyframes();
                if (!allKeyframeTimes.some(existing => Math.abs(existing - time) < 0.0001)) {
                    allKeyframeTimes.push(time);
                    allKeyframeTimes.sort((a, b) => a - b);
                }
            }
        }

        function captureSelectedPosition(position, scrub = null) {
            if (!selectedObjectName) return;
            const entry = selectableObjects[selectedObjectName];
            const clamped = {
                x: THREE.MathUtils.clamp(position.x, -entry.limits.x, entry.limits.x),
                y: THREE.MathUtils.clamp(position.y, -entry.limits.y, entry.limits.y),
                z: THREE.MathUtils.clamp(position.z, -entry.limits.z, entry.limits.z)
            };
            entry.object.position.set(clamped.x, clamped.y, clamped.z);
            updateTransformInputs();

            const capture = activeScrub => activeScrub.capture(({ set }) => {
                set(entry.theatreObject.props.position, clamped);
            });
            if (scrub) {
                capture(scrub);
            } else {
                const resumePlayback = isSequencePlaying;
                if (resumePlayback) setSequencePlaying(false);
                const inputScrub = studio.scrub();
                capture(inputScrub);
                inputScrub.commit();
                if (resumePlayback) setSequencePlaying(true);
            }
            registerSelectedKeyframe();
        }

        function captureSelectedRotation(rotation, scrub = null) {
            if (!selectedObjectName) return;
            const entry = selectableObjects[selectedObjectName];
            const clamped = {
                x: THREE.MathUtils.clamp(rotation.x, -entry.rotationLimits.x, entry.rotationLimits.x),
                y: THREE.MathUtils.clamp(rotation.y, -entry.rotationLimits.y, entry.rotationLimits.y),
                z: THREE.MathUtils.clamp(rotation.z, -entry.rotationLimits.z, entry.rotationLimits.z)
            };
            entry.rotationObject.rotation.set(clamped.x, clamped.y, clamped.z);
            updateTransformInputs();

            const capture = activeScrub => activeScrub.capture(({ set }) => {
                set(entry.theatreObject.props.rotation, clamped);
            });
            if (scrub) {
                capture(scrub);
            } else {
                const resumePlayback = isSequencePlaying;
                if (resumePlayback) setSequencePlaying(false);
                const inputScrub = studio.scrub();
                capture(inputScrub);
                inputScrub.commit();
                if (resumePlayback) setSequencePlaying(true);
            }
            registerSelectedKeyframe();
        }

        Object.entries(transformPositionInputs).forEach(([axis, input]) => {
            input.addEventListener('change', () => {
                if (!selectedObjectName) return;
                const value = Number(input.value);
                if (!Number.isFinite(value)) {
                    updateTransformInputs();
                    return;
                }
                const position = selectableObjects[selectedObjectName].object.position.clone();
                position[axis] = value;
                captureSelectedPosition(position);
            });
        });

        Object.entries(transformRotationInputs).forEach(([axis, input]) => {
            input.addEventListener('change', () => {
                if (!selectedObjectName) return;
                const entry = selectableObjects[selectedObjectName];
                if (!entry.rotationObject) return;
                const degrees = Number(input.value);
                if (!Number.isFinite(degrees)) {
                    updateTransformInputs();
                    return;
                }
                const rotation = entry.rotationObject.rotation.clone();
                rotation[axis] = THREE.MathUtils.degToRad(degrees);
                captureSelectedRotation(rotation);
            });
        });

        transformMoveModeButton.addEventListener('click', () => setTransformMode('translate'));
        transformRotateModeButton.addEventListener('click', () => setTransformMode('rotate'));
        function dispatchTheatreHistoryShortcut(redo) {
            window.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'z',
                code: 'KeyZ',
                ctrlKey: !isMacOS,
                metaKey: isMacOS,
                shiftKey: redo,
                bubbles: true,
                cancelable: true
            }));
        }
        transformUndoButton.addEventListener('click', () => dispatchTheatreHistoryShortcut(false));
        transformRedoButton.addEventListener('click', () => dispatchTheatreHistoryShortcut(true));
        transformSnapInput.addEventListener('change', () => {
            transformControls.setTranslationSnap(
                transformSnapInput.checked && transformMode === 'translate' ? 0.25 : null
            );
            transformControls.setRotationSnap(
                transformSnapInput.checked && transformMode === 'rotate'
                    ? THREE.MathUtils.degToRad(15)
                    : null
            );
        });
        transformSpaceButton.addEventListener('click', () => {
            const useLocalSpace = transformSpaceButton.textContent === 'World';
            transformControls.setSpace(useLocalSpace ? 'local' : 'world');
            transformSpaceButton.textContent = useLocalSpace ? 'Local' : 'World';
        });

        transformControls.addEventListener('dragging-changed', event => {
            if (event.value) {
                wasSequencePlayingBeforeTransform = isSequencePlaying;
                if (wasSequencePlayingBeforeTransform) setSequencePlaying(false);
                controls.enabled = false;
                transformScrub = studio.scrub();
                return;
            }

            if (transformScrub) {
                transformScrub.commit();
                transformScrub = null;
            }
            controls.enabled = !wasSequencePlayingBeforeTransform;
            if (wasSequencePlayingBeforeTransform) setSequencePlaying(true);
            wasSequencePlayingBeforeTransform = false;
        });
        transformControls.addEventListener('objectChange', () => {
            if (!transformScrub || !selectedObjectName) return;
            const entry = selectableObjects[selectedObjectName];
            if (transformMode === 'rotate') {
                captureSelectedRotation(entry.rotationObject.rotation, transformScrub);
            } else {
                captureSelectedPosition(entry.object.position, transformScrub);
            }
        });

        const raycaster = new THREE.Raycaster();
        const pointerPosition = new THREE.Vector2();
        let selectionPointerStart = null;
        let selectionPointerOnGizmo = false;
        renderer.domElement.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            selectionPointerStart = { x: event.clientX, y: event.clientY };
            selectionPointerOnGizmo = transformControls.axis !== null || transformControls.dragging;
        });
        renderer.domElement.addEventListener('pointerup', event => {
            if (!selectionPointerStart) return;
            const moved = Math.hypot(
                event.clientX - selectionPointerStart.x,
                event.clientY - selectionPointerStart.y
            );
            const startedOnGizmo = selectionPointerOnGizmo;
            selectionPointerStart = null;
            selectionPointerOnGizmo = false;
            if (moved > 4 || startedOnGizmo || transformControls.dragging) return;

            const rect = renderer.domElement.getBoundingClientRect();
            pointerPosition.set(
                ((event.clientX - rect.left) / rect.width) * 2 - 1,
                -((event.clientY - rect.top) / rect.height) * 2 + 1
            );
            raycaster.setFromCamera(pointerPosition, camera);
            const hit = raycaster.intersectObjects(selectableRoots, true)[0];
            if (!hit) return;

            let root = hit.object;
            while (root && !objectNameByRoot.has(root)) root = root.parent;
            const objectName = root && objectNameByRoot.get(root);
            if (objectName) selectTimelineObject(objectName);
        });

        function handleScrub(e) {
            const geometry = scrubGeometry || measureTimelineGeometry();
            if (!geometry || geometry.laneWidth <= 0) return;

            const relX = Math.max(0, Math.min(geometry.laneWidth, e.clientX - geometry.laneLeft));
            pendingScrubTime = (relX / geometry.laneWidth) * SEQUENCE_DURATION;
            updatePlayheadUI(pendingScrubTime, geometry);
        }

        function startScrubbing(e) {
            scrubGeometry = measureTimelineGeometry();
            if (!scrubGeometry || scrubGeometry.laneWidth <= 0) return false;
            isScrubbing = true;
            resumeSequenceAfterScrub = isSequencePlaying;
            if (resumeSequenceAfterScrub) setSequencePlaying(false);
            handleScrub(e);
            return true;
        }

        function stopScrubbing(onMove, onUp) {
            applyPendingScrub();
            isScrubbing = false;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            if (resumeSequenceAfterScrub) setSequencePlaying(true);
            resumeSequenceAfterScrub = false;
            scrubGeometry = null;
        }

        function addScrubListeners(e) {
            if (!startScrubbing(e)) return;
            const onMove = (ev) => handleScrub(ev);
            const onUp = () => stopScrubbing(onMove, onUp);
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
        }

        rulerContainer.addEventListener('pointerdown', addScrubListeners);
        playheadHandle.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            addScrubListeners(e);
        });

        document.querySelectorAll('.track-lane').forEach(lane => {
            lane.addEventListener('pointerdown', (e) => {
                if (e.target.classList.contains('keyframe-diamond')) return;
                addScrubListeners(e);
            });
        });

        // 6. Tombol-tombol navigasi playhead
        btnRewind.addEventListener('click', () => seekTimeline(0));
        btnEnd.addEventListener('click', () => seekTimeline(SEQUENCE_DURATION));

        btnPrevKf.addEventListener('click', () => {
            const cur = theatreSheet.sequence.position;
            const prev = allKeyframeTimes.slice().reverse().find(t => t < cur - 0.05);
            seekTimeline(prev !== undefined ? prev : 0);
        });

        btnNextKf.addEventListener('click', () => {
            const cur = theatreSheet.sequence.position;
            const next = allKeyframeTimes.find(t => t > cur + 0.05);
            seekTimeline(next !== undefined ? next : SEQUENCE_DURATION);
        });

        // 7. Collapse / Expand Tracks Panel
        let isTimelineCollapsed = false;
        toggleTimelineCollapseBtn.addEventListener('click', () => {
            isTimelineCollapsed = !isTimelineCollapsed;
            if (isTimelineCollapsed) {
                timelineTracksArea.classList.add('hidden');
                toggleTimelineCollapseBtn.textContent = '▲';
            } else {
                timelineTracksArea.classList.remove('hidden');
                toggleTimelineCollapseBtn.textContent = '▼';
            }
            requestAnimationFrame(measureTimelineGeometry);
        });

        /**
         * ============================================================================
         * 9. INTERACTIVE EDUTAINMENT UI CONTROLS & CAMERA PRESETS
         * ============================================================================
         */
        const infoBadge = document.getElementById('info-badge');
        const infoTitle = document.getElementById('info-title');
        const infoDesc = document.getElementById('info-desc');

        const btnOverview = document.getElementById('btn-overview');
        const btnSatellite = document.getElementById('btn-satellite');
        const btnAstronaut = document.getElementById('btn-astronaut');
        const btnMoon = document.getElementById('btn-moon');
        const toggleOrbitsBtn = document.getElementById('toggle-orbits');
        const toggleTheatreStudioBtn = document.getElementById('toggle-theatre-studio');

        function setActivePresetButton(activeBtn) {
            [btnOverview, btnSatellite, btnAstronaut, btnMoon].forEach(btn => {
                btn.classList.remove('btn-active');
                btn.classList.add('text-indigo-100');
            });
            activeBtn.classList.add('btn-active');
            activeBtn.classList.remove('text-indigo-100');
        }

        const cameraPresets = [
            {
                id: 'overview',
                time: 0,
                button: btnOverview,
                badge: 'EARTH SYSTEM',
                title: 'Close Orbit View',
                description: 'Stylized toon Earth with fluffy clouds, paired closely with a low-orbit satellite, cute astronaut, and the cratered Moon.'
            },
            {
                id: 'satellite',
                time: 3,
                button: btnSatellite,
                badge: 'LOW EARTH ORBIT',
                title: 'Artificial Satellite',
                description: 'Golden telemetry bus with twin cyan solar wings and parabolic dish keeping its antenna pointed toward Earth.'
            },
            {
                id: 'moon',
                time: 6,
                button: btnMoon,
                badge: 'NATURAL SATELLITE',
                title: 'The Moon',
                description: 'Tidally locked cream-toned Moon dotted with rounded craters, orbiting closely along its dashed golden trajectory.'
            },
            {
                id: 'astronaut',
                time: 9,
                button: btnAstronaut,
                badge: 'SPACEWALK',
                title: 'Cosmic Astronaut',
                description: 'Cute & cool zero-gravity explorer with a dark visor, cyan reflection, rosy cheeks, jetpack, and pink gloves.'
            }
        ];
        let activeCameraPreset = null;

        function updateCameraPresetFromTime(time) {
            let selectedPreset = cameraPresets[0];
            let shortestDistance = Infinity;

            cameraPresets.forEach(preset => {
                const distance = preset.id === 'overview'
                    ? Math.min(time, SEQUENCE_DURATION - time)
                    : Math.abs(time - preset.time);
                if (distance < shortestDistance) {
                    selectedPreset = preset;
                    shortestDistance = distance;
                }
            });

            if (selectedPreset === activeCameraPreset) return;
            activeCameraPreset = selectedPreset;
            setActivePresetButton(selectedPreset.button);
            infoBadge.textContent = selectedPreset.badge;
            infoTitle.textContent = selectedPreset.title;
            infoDesc.textContent = selectedPreset.description;
        }

        btnOverview.addEventListener('click', () => seekTimeline(0));
        btnSatellite.addEventListener('click', () => seekTimeline(3));
        btnMoon.addEventListener('click', () => seekTimeline(6));
        btnAstronaut.addEventListener('click', () => seekTimeline(9));

        let showOrbits = true;
        toggleOrbitsBtn.addEventListener('click', () => {
            showOrbits = !showOrbits;
            orbitLinesGroup.visible = showOrbits;
            toggleOrbitsBtn.style.opacity = showOrbits ? '1' : '0.45';
        });

        toggleTheatreStudioBtn.addEventListener('click', () => {
            if (studio.ui.isHidden) {
                wasSequencePlayingBeforeStudio = isSequencePlaying;
                setSequencePlaying(false);
                document.getElementById('studio-timeline').classList.add('hidden');
                studio.ui.restore();
                toggleTheatreStudioBtn.textContent = 'Back to Preview Timeline';
                toggleTheatreStudioBtn.title = 'Close keyframe editor and return to preview timeline';
            } else {
                studio.ui.hide();
                document.getElementById('studio-timeline').classList.remove('hidden');
                requestAnimationFrame(measureTimelineGeometry);
                toggleTheatreStudioBtn.textContent = 'Edit Keyframes';
                toggleTheatreStudioBtn.title = 'Open Theatre.js keyframe editor';
                if (wasSequencePlayingBeforeStudio) setSequencePlaying(true);
                else theatreSheet.sequence.pause();
                wasSequencePlayingBeforeStudio = false;
            }
        });

        window.addEventListener('keydown', (event) => {
            if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
                (event.key.toLowerCase() === 'y' || event.code === 'KeyY')) {
                const target = event.composedPath ? event.composedPath()[0] : event.target;
                const isTextEntry = target instanceof HTMLElement &&
                    (target.isContentEditable || target.matches('input, textarea, select'));
                if (isTextEntry) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                dispatchTheatreHistoryShortcut(true);
                return;
            }
            if (event.altKey && event.code === 'Backslash') {
                event.preventDefault();
                event.stopImmediatePropagation();
                toggleTheatreStudioBtn.click();
            }
        }, true);

        togglePlayBtn.addEventListener('click', () => {
            setSequencePlaying(!isSequencePlaying);
        });

        /**
         * ============================================================================
         * 10. RESPONSIVE RESIZE HANDLER & MAIN ANIMATION LOOP
         * ============================================================================
         */
        window.addEventListener('resize', () => {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        });

        function animate() {
            requestAnimationFrame(animate);

            applyPendingScrub();
            const timelineTime = theatreSheet.sequence.position;
            const starTime = starClock.getElapsedTime();

            // 1. Sinyal denyut pemancar satelit (beacon pulse ring)
            const pulsePhase = (timelineTime * 1.8) % 1;
            const pulse = 1 + 0.55 * pulsePhase;
            satelliteObj.pulseRing.scale.setScalar(pulse);
            satelliteObj.pulseRing.material.opacity = 1 - pulsePhase;

            // 2. Kelap-kelip 4-point cosmic sparkle stars
            sparkleSprites.forEach(sp => {
                const { baseScale, phase, speed } = sp.userData;
                const twinkle = 0.72 + 0.38 * Math.sin(starTime * speed + phase);
                sp.scale.set(baseScale * twinkle, baseScale * twinkle, 1);
            });

            // Sinkronkan indikator dan animasi kamera dengan posisi sequence Theatre.js
            if (!isScrubbing) {
                updatePlayheadUI(theatreSheet.sequence.position);
            }

            if (selectedObjectName) {
                updateSelectionHighlight();
                updateTransformInputs();
            }

            controls.update();
            renderer.render(scene, camera);
        }

        animate();
    
