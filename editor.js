        import * as THREE from 'three';
        import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
        import { TransformControls } from 'three/addons/controls/TransformControls.js';
        import { getProject, types, studio } from './theatre.bundle.js';
        import { createChiptuneSfx } from './audio/chiptune-sfx.js';
        import { allocateAudioRows } from './audio/timeline-layout.mjs';

        const theatreStateResponse = await fetch('/api/theatre-state');
        if (!theatreStateResponse.ok) {
            throw new Error(`State Theatre.js gagal dimuat (HTTP ${theatreStateResponse.status}).`);
        }
        const defaultTheatreState = await theatreStateResponse.json();

        const rocketExitConfigResponse = await fetch('/animations/rocket-exit.json');
        if (!rocketExitConfigResponse.ok) {
            throw new Error(`Konfigurasi animasi roket gagal dimuat (HTTP ${rocketExitConfigResponse.status}).`);
        }
        const rocketExitConfig = await rocketExitConfigResponse.json();
        if (rocketExitConfig.enabled !== undefined && typeof rocketExitConfig.enabled !== 'boolean') {
            throw new Error('Pengaturan enabled animasi roket tidak valid.');
        }
        const soundCueResponse = await fetch('/animations/sound-cues.json');
        if (!soundCueResponse.ok) {
            throw new Error(`Konfigurasi efek suara gagal dimuat (HTTP ${soundCueResponse.status}).`);
        }
        const soundCueConfig = await soundCueResponse.json();
        const rocketExplosionConfig = rocketExitConfig.explosion;
        if (!rocketExplosionConfig ||
            !Number.isFinite(rocketExplosionConfig.time) ||
            rocketExplosionConfig.time < 0 ||
            rocketExplosionConfig.time > rocketExitConfig.sequenceLength ||
            !Number.isFinite(rocketExplosionConfig.debrisLifetime) ||
            rocketExplosionConfig.debrisLifetime <= 0 ||
            !Number.isFinite(rocketExplosionConfig.flashDuration) ||
            rocketExplosionConfig.flashDuration <= 0 ||
            !Number.isInteger(rocketExplosionConfig.fragmentCount) ||
            rocketExplosionConfig.fragmentCount < 8 ||
            rocketExplosionConfig.fragmentCount > 80 ||
            !Number.isFinite(rocketExplosionConfig.fragmentSpeed) ||
            rocketExplosionConfig.fragmentSpeed <= 0) {
            throw new Error('Konfigurasi ledakan roket tidak valid.');
        }
        const astronautExitConfig = rocketExitConfig.astronautExit;
        const astronautScaleTransition = astronautExitConfig?.scaleTransition;
        if (!astronautScaleTransition ||
            !Number.isFinite(astronautScaleTransition.startTime) ||
            !Number.isFinite(astronautScaleTransition.endTime) ||
            astronautScaleTransition.startTime >= astronautScaleTransition.endTime ||
            !Number.isFinite(astronautScaleTransition.startScale) ||
            astronautScaleTransition.startScale <= 0) {
            throw new Error('Konfigurasi skala animasi keluar astronot tidak valid.');
        }

        const celShadedStyle = window.CelShaded.createStyle(THREE, {
            createVisorTexture: false
        });

        studio.initialize({ usePersistentStorage: false });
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

        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({
                antialias: true,
                powerPreference: 'high-performance'
            });
        } catch (error) {
            const message = document.createElement('div');
            message.setAttribute('role', 'alert');
            message.style.cssText =
                'position:absolute;top:24px;left:50%;transform:translateX(-50%);' +
                'z-index:50;max-width:90vw;padding:12px 16px;border:1px solid #fca5a5;' +
                'border-radius:8px;background:#3f151e;color:white;font:14px/1.5 sans-serif;';
            message.textContent =
                'Editor tidak dapat membuat konteks WebGL. Periksa dukungan WebGL dan akselerasi perangkat keras di browser, lalu muat ulang.';
            container.appendChild(message);
            throw error;
        }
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
        const transformControlsHelper = transformControls.getHelper();
        transformControlsHelper.visible = false;
        scene.add(transformControlsHelper);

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
            orbitGuidesDefinition,
            rocketDefinition,
            adriftPropsDefinition
        ] = await Promise.all([
            loadObjectDefinition('earth', 'Earth', 'earth'),
            loadObjectDefinition('clouds', 'Clouds', 'cloud-clusters'),
            loadObjectDefinition('satellite', 'Satellite', 'satellite'),
            loadObjectDefinition('moon', 'Moon', 'moon'),
            loadObjectDefinition('chibi-astronaut', 'ChibiAstronaut', 'chibi-astronaut'),
            loadObjectDefinition('lamp', 'Lamp', 'lamp'),
            loadObjectDefinition('orbit-guides', 'OrbitGuides', 'orbit-guides'),
            loadObjectDefinition('rocket', 'Rocket', 'rocket'),
            loadObjectDefinition('adrift-props', 'AdriftProps', 'adrift-props')
        ]);
        const earthConfig = earthDefinition.config;
        const cloudsConfig = cloudsDefinition.config;
        const satelliteConfig = satelliteDefinition.config;
        const moonConfig = moonDefinition.config;
        const astronautConfig = astronautDefinition.config || {};
        const lampConfig = lampDefinition.config;
        const orbitGuidesConfig = orbitGuidesDefinition.config;
        const rocketConfig = rocketDefinition.config;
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

        function createStylizedRocket() {
            const { object: group, references } = buildJsonModel(
                rocketDefinition.model,
                rocketConfig
            );
            scene.add(group);
            const flame = references.get('exhaustFlame');
            const innerFlame = references.get('innerExhaustFlame');
            const hatchDoor = references.get('rocketHatchDoor');
            flame.visible = false;
            innerFlame.visible = false;
            return { group, flame, innerFlame, hatchDoor };
        }

        const rocketObj = createStylizedRocket();
        const rocketHatchDoorClosedY = rocketObj.hatchDoor.position.y;
        const rocketExplosionOrigin = new THREE.Vector3();
        const rocketExplosionDebrisGeometry = [
            new THREE.TetrahedronGeometry(0.1, 0),
            new THREE.BoxGeometry(0.12, 0.1, 0.1),
            new THREE.OctahedronGeometry(0.09, 0)
        ];
        const rocketExplosionDebrisColors = [
            0xf8fafc, 0xfb7185, 0x38bdf8, 0xfbbf24, 0x64748b
        ];
        const rocketExplosionDebris = Array.from(
            { length: rocketExplosionConfig.fragmentCount },
            (_, index) => {
                const material = new THREE.MeshBasicMaterial({
                    color: rocketExplosionDebrisColors[index % rocketExplosionDebrisColors.length],
                    transparent: true,
                    opacity: 0,
                    depthWrite: false
                });
                const mesh = new THREE.Mesh(
                    rocketExplosionDebrisGeometry[index % rocketExplosionDebrisGeometry.length],
                    material
                );
                const vertical = 1 - 2 * (index + 0.5) /
                    rocketExplosionConfig.fragmentCount;
                const ringRadius = Math.sqrt(1 - vertical * vertical);
                const angle = index * 2.399963229728653;
                const direction = new THREE.Vector3(
                    Math.cos(angle) * ringRadius,
                    vertical,
                    Math.sin(angle) * ringRadius
                );
                mesh.visible = false;
                scene.add(mesh);
                return {
                    mesh,
                    material,
                    direction,
                    speed: rocketExplosionConfig.fragmentSpeed *
                        (0.65 + (index % 7) * 0.1),
                    spin: new THREE.Vector3(
                        1 + (index % 3),
                        1.5 + (index % 5) * 0.35,
                        0.8 + (index % 4) * 0.4
                    )
                };
            }
        );
        const rocketExplosionFlashMaterial = new THREE.MeshBasicMaterial({
            color: 0xffe6a3,
            transparent: true,
            opacity: 0,
            depthWrite: false
        });
        const rocketExplosionFlash = new THREE.Mesh(
            new THREE.SphereGeometry(1, 16, 12),
            rocketExplosionFlashMaterial
        );
        rocketExplosionFlash.visible = false;
        scene.add(rocketExplosionFlash);
        const rocketExplosionLight = new THREE.PointLight(0xffbd63, 0, 5, 2);
        scene.add(rocketExplosionLight);
        const rocketHatchLight = new THREE.PointLight(0xffd98a, 0, 2.8, 2);
        rocketHatchLight.position.set(0, -0.05, 0.2);
        rocketObj.group.add(rocketHatchLight);
        const rocketHatchGlowMaterial = new THREE.MeshBasicMaterial({
            color: 0xffe4a3,
            transparent: true,
            opacity: 0,
            depthWrite: false
        });
        const rocketHatchGlow = new THREE.Mesh(
            new THREE.BoxGeometry(0.34, 0.46, 0.012),
            rocketHatchGlowMaterial
        );
        rocketHatchGlow.position.set(0, -0.05, 0.323);
        rocketObj.group.add(rocketHatchGlow);
        const rocketSurfacePosition = new THREE.Vector3(
            -0.998107,
            2.394656,
            1.696882
        );
        const rocketLaunchNormal = rocketSurfacePosition.clone().normalize();
        const rocketStartPosition = rocketSurfacePosition.clone()
            .addScaledVector(rocketLaunchNormal, 0.22);
        const rocketFlightWaypoints = [
            { time: 4.7, position: rocketStartPosition.clone()
                .addScaledVector(rocketLaunchNormal, 0.18) },
            { time: 5.4, position: new THREE.Vector3(-1.36, 3.05, 2.4) },
            { time: 6.4, position: new THREE.Vector3(-1.0, 3.9, 3.2) },
            { time: 7.3, position: new THREE.Vector3(-0.25, 4.55, 4.2) },
            { time: 8.2, position: new THREE.Vector3(0.65, 5.2, 5.2) },
            { time: 9.2, position: new THREE.Vector3(1.65, 5.8, 6.2) },
            { time: 10.2, position: new THREE.Vector3(2.65, 6.3, 7.1) },
            { time: 11.1, position: new THREE.Vector3(3.55, 6.8, 8.0) },
            { time: 12, position: new THREE.Vector3(4.4, 7.4, 9.0) }
        ];
        function sampleRocketFlightPosition(time) {
            if (time <= rocketFlightWaypoints[0].time) {
                return rocketFlightWaypoints[0].position.clone();
            }
            for (let index = 1; index < rocketFlightWaypoints.length; index += 1) {
                const next = rocketFlightWaypoints[index];
                const previous = rocketFlightWaypoints[index - 1];
                if (time <= next.time) {
                    const progress = (time - previous.time) / (next.time - previous.time);
                    return previous.position.clone().lerp(next.position, progress);
                }
            }
            return rocketFlightWaypoints[rocketFlightWaypoints.length - 1].position.clone();
        }
        function sampleRocketFlightDirection(time) {
            const before = sampleRocketFlightPosition(Math.max(4.7, time - 0.08));
            const after = sampleRocketFlightPosition(Math.min(12, time + 0.08));
            const direction = after.sub(before);
            return direction.lengthSq() > 0
                ? direction.normalize()
                : rocketLaunchNormal.clone();
        }

        const rocketSmokeGeometry = new THREE.SphereGeometry(1, 12, 10);
        const rocketSmokeColors = [0xe2e8f0, 0xcbd5e1, 0xf1f5f9];
        function createRocketSmokePuffs(count, firstTime, interval, sizeRange) {
            return Array.from({ length: count }, (_, index) => {
                const material = new THREE.MeshBasicMaterial({
                    color: rocketSmokeColors[index % rocketSmokeColors.length],
                    transparent: true,
                    opacity: 0,
                    depthWrite: false
                });
                const mesh = new THREE.Mesh(rocketSmokeGeometry, material);
                mesh.visible = false;
                scene.add(mesh);
                return {
                    mesh,
                    material,
                    index,
                    spawnTime: firstTime + index * interval,
                    size: sizeRange[0] +
                        (index % 5) / 4 * (sizeRange[1] - sizeRange[0]),
                    angle: index * 2.399963229728653
                };
            });
        }
        const rocketGroundSmokePuffs = createRocketSmokePuffs(24, 2.9, 0.13, [0.12, 0.22]);
        const rocketTrailSmokePuffs = createRocketSmokePuffs(54, 4.72, 0.14, [0.07, 0.13]);
        const rocketSmokeSide = new THREE.Vector3(1, 0, 0)
            .addScaledVector(rocketLaunchNormal, -rocketLaunchNormal.x)
            .normalize();
        const rocketSmokeCross = new THREE.Vector3()
            .crossVectors(rocketLaunchNormal, rocketSmokeSide)
            .normalize();

        function updateRocketLaunchEffects(time) {
            if (rocketExitConfig.enabled === false) {
                rocketObj.group.visible = true;
                rocketObj.flame.visible = false;
                rocketObj.innerFlame.visible = false;
                astronautObj.group.visible = true;
                astronautObj.group.scale.setScalar(astronautOriginalScale);
                return;
            }
            const explosionAge = time - rocketExplosionConfig.time;
            rocketObj.group.visible = explosionAge < 0;
            rocketExplosionDebris.forEach(fragment => {
                if (explosionAge < 0 ||
                    explosionAge >= rocketExplosionConfig.debrisLifetime) {
                    fragment.mesh.visible = false;
                    return;
                }
                const age = Math.max(0, explosionAge);
                rocketExplosionOrigin.copy(rocketObj.group.position);
                fragment.mesh.position.copy(rocketExplosionOrigin)
                    .addScaledVector(fragment.direction, fragment.speed * age);
                fragment.mesh.position.y -= 0.7 * age * age;
                fragment.mesh.rotation.set(
                    fragment.spin.x * age,
                    fragment.spin.y * age,
                    fragment.spin.z * age
                );
                fragment.material.opacity = Math.min(
                    1,
                    Math.max(0, (rocketExplosionConfig.debrisLifetime - age) /
                        (rocketExplosionConfig.debrisLifetime * 0.28))
                );
                fragment.mesh.visible = true;
            });
            const flashProgress = explosionAge / rocketExplosionConfig.flashDuration;
            rocketExplosionFlash.visible =
                explosionAge >= 0 && explosionAge < rocketExplosionConfig.flashDuration;
            if (rocketExplosionFlash.visible) {
                rocketExplosionOrigin.copy(rocketObj.group.position);
                rocketExplosionFlash.position.copy(rocketExplosionOrigin);
                rocketExplosionFlash.scale.setScalar(0.16 + flashProgress * 1.35);
                rocketExplosionFlashMaterial.opacity = 0.92 * (1 - flashProgress);
            } else {
                rocketExplosionFlashMaterial.opacity = 0;
            }
            rocketExplosionLight.position.copy(rocketObj.group.position);
            rocketExplosionLight.intensity = rocketExplosionFlash.visible
                ? 8 * (1 - flashProgress)
                : 0;

            const ignition = THREE.MathUtils.clamp((time - 3) / 0.9, 0, 1);
            const flamePulse = 0.92 + 0.08 * Math.sin(time * 24);
            const engineShutdown = THREE.MathUtils.clamp((12 - time) / 0.45, 0, 1);
            const smokeFade = 1 - THREE.MathUtils.clamp((time - 12) / 2.2, 0, 1);
            rocketObj.flame.visible = time >= 3 && time < 12;
            rocketObj.innerFlame.visible = rocketObj.flame.visible;
            rocketObj.flame.scale.y = (0.35 + ignition * 1.1) * flamePulse * engineShutdown;
            rocketObj.innerFlame.scale.y = (0.35 + ignition * 0.8) * flamePulse * engineShutdown;

            rocketGroundSmokePuffs.forEach(puff => {
                const age = time - puff.spawnTime;
                const lifetime = 4.4;
                if (age < 0 || age >= lifetime) {
                    puff.mesh.visible = false;
                    return;
                }
                const growth = Math.min(age / 2.5, 1);
                const spread = puff.size * (0.5 + growth * 1.5);
                const cloudDirection = rocketSurfacePosition.clone()
                    .addScaledVector(rocketSmokeSide, Math.cos(puff.angle) * spread)
                    .addScaledVector(rocketSmokeCross, Math.sin(puff.angle) * spread)
                    .normalize();
                puff.mesh.position.copy(cloudDirection)
                    .multiplyScalar(earthRadius + 0.04 + growth * 0.35);
                puff.mesh.scale.setScalar(puff.size * (0.65 + growth * 1.6));
                puff.material.opacity = 0.58 *
                    Math.min(age / 0.16, 1) *
                    Math.max(0, 1 - age / lifetime) *
                    smokeFade;
                puff.mesh.visible = true;
            });

            rocketTrailSmokePuffs.forEach(puff => {
                const age = time - puff.spawnTime;
                const lifetime = 4.2;
                if (age < 0 || age >= lifetime) {
                    puff.mesh.visible = false;
                    return;
                }
                const direction = sampleRocketFlightDirection(puff.spawnTime);
                const side = new THREE.Vector3(-direction.z, 0, direction.x);
                if (side.lengthSq() > 0) side.normalize();
                puff.mesh.position.copy(sampleRocketFlightPosition(puff.spawnTime))
                    .addScaledVector(direction, -0.15 - age * 0.16)
                    .addScaledVector(side, Math.sin(puff.angle) * (0.04 + age * 0.035))
                    .add(new THREE.Vector3(0, age * 0.06, 0));
                puff.mesh.scale.setScalar(puff.size * (0.7 + age * 0.35));
                puff.material.opacity = 0.48 *
                    Math.min(age / 0.12, 1) *
                    Math.max(0, 1 - age / lifetime) *
                    smokeFade;
                puff.mesh.visible = true;
            });

            astronautObj.group.visible = time >= astronautScaleTransition.startTime;
            if (astronautObj.group.visible) {
                const exitProgress = THREE.MathUtils.clamp(
                    (time - astronautScaleTransition.startTime) /
                        (astronautScaleTransition.endTime - astronautScaleTransition.startTime),
                    0,
                    1
                );
                const easedExitProgress = exitProgress * exitProgress *
                    (3 - 2 * exitProgress);
                astronautObj.group.scale.setScalar(
                    astronautScaleTransition.startScale +
                    (astronautOriginalScale - astronautScaleTransition.startScale) *
                    easedExitProgress
                );
            }
        }

        /**
         * ============================================================================
         * 8B. CUTE & COOL STYLIZED ASTRONAUT FLOATING FREELY NEARBY
         * ============================================================================
         */
        const astronautBasePos = new THREE.Vector3().fromArray(
            astronautConfig.basePosition || [4.35, 1.35, 2.25]
        );

        function createCuteCoolAstronaut() {
            const { object: group, references } = window.CharacterJsonModel.build(
                THREE,
                celShadedStyle,
                astronautDefinition.model,
                astronautConfig,
                astronautDefinition.materials
            );
            if (!astronautDefinition.model.position) group.position.copy(astronautBasePos);
            if (!astronautDefinition.model.scale) {
                group.scale.setScalar(Number.isFinite(astronautConfig.scale)
                    ? astronautConfig.scale
                    : 0.5);
            }
            scene.add(group);
            return {
                group,
                references,
                headGroup: references.get('headGroup'),
                leftArmGroup: references.get('leftArmGroup'),
                rightArmGroup: references.get('rightArmGroup'),
                leftLegGroup: references.get('leftLegGroup'),
                rightLegGroup: references.get('rightLegGroup')
            };
        }

        const astronautObj = createCuteCoolAstronaut();
        const adriftProps = buildJsonModel(adriftPropsDefinition.model, adriftPropsDefinition.config);
        scene.add(adriftProps.object);
        astronautObj.group.add(adriftProps.references.get('thruster'));
        const crewmate = window.CharacterJsonModel.build(
            THREE, celShadedStyle, astronautDefinition.model,
            astronautConfig, astronautDefinition.materials
        ).object;
        crewmate.position.set(-2.2, 2.4, 1);
        crewmate.scale.setScalar(0.23);
        scene.add(crewmate);
        astronautObj.group.visible = false;
        const astronautOriginalScale = astronautObj.group.scale.x;
        const astronautAnimationBoneLengths = Object.fromEntries(
            astronautDefinition.rig.bones.map(bone => [bone.id, bone.length])
        );
        const astronautBonesById = new Map(
            astronautDefinition.rig.bones.map(bone => [bone.id, bone])
        );
        astronautAnimationBoneLengths.height = ['abdomen', 'chest', 'neck', 'head']
            .reduce((total, boneId) => {
                const bone = astronautBonesById.get(boneId);
                return total + (bone ? bone.length : 0);
            }, 0);
        const astronautAnimationGroups = [{
            id: 'root',
            legacyId: 'root',
            lengthAxis: 'all',
            positionLengthKey: 'height',
            object: astronautObj.group
        }];
        const astronautBoneIdsByVisualGroup = new Map();
        Object.entries(astronautDefinition.mapping.rigBoneToVisualGroup)
            .forEach(([boneId, groupId]) => {
                if (!astronautBoneIdsByVisualGroup.has(groupId)) {
                    astronautBoneIdsByVisualGroup.set(groupId, []);
                }
                astronautBoneIdsByVisualGroup.get(groupId).push(boneId);
            });
        astronautBoneIdsByVisualGroup.forEach((boneIds, visualGroupId) => {
            const firstBone = astronautBonesById.get(boneIds[0]);
            const positionLengthKey = visualGroupId === 'torsoGroup' ||
                visualGroupId === 'headGroup' ||
                !firstBone.parent ||
                firstBone.parentAnchor === 'root'
                ? 'height'
                : firstBone.parent;
            astronautAnimationGroups.push({
                id: boneIds.slice().sort().join('_'),
                legacyId: visualGroupId,
                lengthAxis: visualGroupId.endsWith('FootGroup')
                    ? 'z'
                    : /ArmGroup|HandGroup/.test(visualGroupId)
                        ? 'x'
                        : 'y',
                positionLengthKey,
                object: astronautObj.references.get(visualGroupId)
            });
        });
        const astronautAnimationGroupById = new Map(
            astronautAnimationGroups.map(group => [group.id, group])
        );
        const astronautAnimationGroupByLegacyId = new Map(
            astronautAnimationGroups
                .filter(group => group.legacyId !== group.id)
                .map(group => [group.legacyId, group])
        );
        const astronautRigRestPose = new Map(
            astronautAnimationGroups
                .filter(group => group.id !== 'root')
                .map(group => [group.id, {
                    position: group.object.position.clone(),
                    quaternion: group.object.quaternion.clone(),
                    scale: group.object.scale.clone()
                }])
        );
        const astronautAnimationCorrectionOrder = astronautAnimationGroups.slice().sort(
            (first, second) => {
                if (first.id === 'root') return -1;
                if (second.id === 'root') return 1;
                const depth = group => {
                    let value = 0;
                    for (let parent = group.object.parent;
                        parent && parent !== astronautObj.group;
                        parent = parent.parent) {
                        value++;
                    }
                    return value;
                };
                return depth(first) - depth(second);
            }
        );
        const astronautTheatreBasePose = {
            position: astronautObj.group.position.clone(),
            quaternion: astronautObj.group.quaternion.clone(),
            scale: astronautObj.group.scale.clone()
        };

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

        const rocketTheatre = theatreSheet.object('Rocket', {
            position: types.compound({
                x: types.number(rocketConfig.defaultPosition[0], { range: [-15, 15] }),
                y: types.number(rocketConfig.defaultPosition[1], { range: [-15, 15] }),
                z: types.number(rocketConfig.defaultPosition[2], { range: [-15, 15] })
            }),
            rotation: types.compound({
                x: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                y: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] }),
                z: types.number(0, { range: [-Math.PI * 2, Math.PI * 2] })
            }),
            scale: types.number(rocketConfig.modelScale, { range: [0.05, 1.5] }),
            hatchOpen: types.number(0, { range: [0, 1] })
        });
        rocketTheatre.onValuesChange(({ position, rotation, scale, hatchOpen }) => {
            rocketObj.group.position.set(position.x, position.y, position.z);
            rocketObj.group.rotation.set(rotation.x, rotation.y, rotation.z);
            rocketObj.group.scale.setScalar(scale);
            rocketObj.hatchDoor.position.y = rocketHatchDoorClosedY - hatchOpen * 0.72;
            rocketHatchLight.intensity = hatchOpen * 2.4;
            rocketHatchGlowMaterial.opacity = hatchOpen * 0.88;
            rocketHatchGlow.visible = hatchOpen > 0.01;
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
            })
        });
        astronautTheatre.onValuesChange((vals) => {
            astronautObj.group.position.set(vals.position.x, vals.position.y, vals.position.z);
            astronautObj.group.rotation.set(vals.rotation.x, vals.rotation.y, vals.rotation.z);
            astronautTheatreBasePose.position.copy(astronautObj.group.position);
            astronautTheatreBasePose.quaternion.copy(astronautObj.group.quaternion);
            astronautTheatreBasePose.scale.copy(astronautObj.group.scale);
        });

        const adriftPropsTheatre = theatreSheet.object('AdriftProps', {
            waterVisible: types.number(0, { range: [0, 1] }),
            payloadVisible: types.number(0, { range: [0, 1] }),
            payloadX: types.number(2, { range: [-15, 15] }),
            distanceVisible: types.number(0, { range: [0, 1] }),
            distanceScale: types.number(1, { range: [0, 2] }),
            thrusterVisible: types.number(0, { range: [0, 1] }),
            crewmateVisible: types.number(0, { range: [0, 1] }),
            oxygenVisible: types.number(0, { range: [0, 1] }),
            oxygenLevel: types.number(1, { range: [0, 1] })
        });
        adriftPropsTheatre.onValuesChange(values => {
            adriftProps.references.get('water').visible = values.waterVisible >= 0.5;
            const payload = adriftProps.references.get('payload');
            payload.visible = values.payloadVisible >= 0.5;
            payload.position.set(values.payloadX, 2.2, 1.5);
            const distance = adriftProps.references.get('distance');
            distance.visible = values.distanceVisible >= 0.5;
            distance.scale.x = values.distanceScale;
            adriftProps.references.get('thruster').visible = values.thrusterVisible >= 0.5;
            crewmate.visible = values.crewmateVisible >= 0.5;
            adriftProps.references.get('oxygen').visible = values.oxygenVisible >= 0.5;
            const oxygenFill = adriftProps.references.get('oxygenFill');
            oxygenFill.scale.x = values.oxygenLevel;
            oxygenFill.position.x = -(1 - values.oxygenLevel) * 0.525;
        });

        theatreSheet.sequence.pause();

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
        const BASE_TOTAL_FRAMES = SEQUENCE_DURATION * FRAME_RATE;
        if (soundCueConfig.frameRate !== FRAME_RATE ||
            soundCueConfig.durationFrames !== BASE_TOTAL_FRAMES) {
            throw new Error('Rentang frame efek suara tidak cocok dengan sequence Theatre.');
        }
        const chiptuneSfx = createChiptuneSfx(soundCueConfig);
        const togglePlayBtn = document.getElementById('toggle-play-sequence');
        const playIcon = document.getElementById('play-icon');
        const playText = document.getElementById('play-text');
        const audioToggleButton = document.getElementById('toggle-8bit-audio');
        const audioToggleText = document.getElementById('toggle-8bit-audio-text');
        let audioEnabled = false;
        let isSequencePlaying = false;
        let timelinePosition = 0;
        let timelinePublishTimer = null;
        let timelinePublishInFlight = false;
        let timelinePublishPending = false;
        let timelinePublishErrorReported = false;
        let timelineRangeStartFrame = 0;
        let timelineRangeEndFrame = BASE_TOTAL_FRAMES;
        let timelineRangeEndFollowsContent = true;
        let timelineLoopEnabled = true;
        let previousPlaybackTimestamp = null;
        let resumeSequenceAfterScrub = false;
        let wasSequencePlayingBeforeStudio = false;
        let timelinePositionBeforeStudio = null;

        async function setAudioEnabled(enabled) {
            if (enabled === audioEnabled) return true;
            if (!enabled) {
                chiptuneSfx.disable();
                audioEnabled = false;
                audioToggleButton.setAttribute('aria-pressed', 'false');
                audioToggleButton.title = 'Aktifkan efek suara chiptune 8-bit';
                audioToggleText.textContent = 'Audio 8-bit Off';
                return true;
            }
            audioToggleButton.disabled = true;
            try {
                await chiptuneSfx.enable();
                audioEnabled = true;
                audioToggleButton.setAttribute('aria-pressed', 'true');
                audioToggleButton.title = 'Nonaktifkan efek suara chiptune 8-bit';
                audioToggleText.textContent = 'Audio 8-bit On';
                return true;
            } catch (error) {
                audioToggleButton.title = `Audio gagal diaktifkan: ${error.message}`;
                audioToggleText.textContent = 'Audio gagal';
                console.error('Gagal mengaktifkan efek suara 8-bit:', error);
                return false;
            } finally {
                audioToggleButton.disabled = false;
            }
        }

        audioToggleButton.addEventListener('click', () => {
            void setAudioEnabled(!audioEnabled);
        });

        window.addEventListener('beforeunload', () => {
            chiptuneSfx.dispose().catch(error => {
                console.error('Gagal menutup audio chiptune:', error);
            });
        });

        const timeDisplay = document.getElementById('time-display');
        const frameDisplay = document.getElementById('frame-display');
        const rulerContainer = document.getElementById('ruler-container');
        const timelineContent = document.getElementById('timeline-content');
        const tracksWrapper = document.getElementById('tracks-wrapper');
        const timelineFooter = document.getElementById('studio-timeline');
        const audioTrackRows = document.getElementById('audio-track-rows');
        const narrationTrackRows = document.getElementById('narration-track-rows');
        const narrationTimelineUi = {
            picker: document.getElementById('narration-picker'),
            projectList: document.getElementById('narration-project-list'),
            status: document.getElementById('narration-picker-status'),
            frame: document.getElementById('narration-picker-frame'),
            close: document.getElementById('narration-picker-close')
        };
        const playheadLine = document.getElementById('timeline-playhead-line');
        const playheadHandle = document.getElementById('timeline-playhead-handle');
        const timelineTracksArea = document.getElementById('timeline-tracks-area');
        const toggleTimelineCollapseBtn = document.getElementById('toggle-timeline-collapse');
        const timelineRangeStartInput = document.getElementById('timeline-range-start');
        const timelineRangeEndInput = document.getElementById('timeline-range-end');
        const timelineRangeEndAutoButton = document.getElementById('timeline-range-end-auto');
        const timelineLoopInput = document.getElementById('timeline-loop-enabled');
        const detachedTimelineButton = document.getElementById('btn-open-detached-timeline');
        const timelineShareDialog = document.getElementById('timeline-share-dialog');
        const timelineShareUrl = document.getElementById('timeline-share-url');
        const timelineShareStatus = document.getElementById('timeline-share-status');
        const TIMELINE_LABEL_WIDTH = 168;
        let timelinePixelsPerFrame = Math.max(
            (timelineTracksArea.clientWidth - TIMELINE_LABEL_WIDTH) / BASE_TOTAL_FRAMES,
            (760 - TIMELINE_LABEL_WIDTH) / BASE_TOTAL_FRAMES
        );
        let timelineGeometry = null;
        let scrubGeometry = null;
        let pendingScrubTime = null;

        const btnRewind = document.getElementById('btn-timeline-rewind');
        const btnEnd = document.getElementById('btn-timeline-end');
        const btnPrevKf = document.getElementById('btn-timeline-prev-kf');
        const btnNextKf = document.getElementById('btn-timeline-next-kf');
        const astronautAnimationUi = {
            add: document.getElementById('btn-add-astronaut-animation'),
            remove: document.getElementById('btn-remove-astronaut-animation'),
            picker: document.getElementById('astronaut-animation-picker'),
            close: document.getElementById('btn-close-astronaut-animation-picker'),
            cancel: document.getElementById('btn-cancel-astronaut-animation-picker'),
            select: document.getElementById('astronaut-animation-select'),
            apply: document.getElementById('btn-apply-astronaut-animation'),
            copy: document.getElementById('btn-copy-astronaut-animation'),
            paste: document.getElementById('btn-paste-astronaut-animation'),
            insertFrame: document.getElementById('astronaut-animation-insert-frame'),
            pickerStatus: document.getElementById('astronaut-animation-picker-status'),
            status: document.getElementById('astronaut-animation-timeline-status')
        };
        let astronautAnimationLibrary = [];
        let astronautAnimationLibraryById = new Map();
        let astronautAnimationInstances = [];
        let selectedAstronautAnimationInstanceId = null;
        let astronautAnimationPickerStartFrame = 0;
        let astronautAnimationPickerShouldResumePlayback = false;
        let astronautAnimationLibraryPromise = null;
        let copiedAstronautAnimationClip = null;
        let isPastingAstronautAnimationClip = false;
        let narrationTimelineItems = [];
        let narrationLibrary = [];
        const selectedNarrationItemIds = new Set();
        let copiedNarrationItems = [];
        let narrationTimelineSaveQueue = Promise.resolve();
        let narrationTimelineReady = false;
        let narrationEditInFlight = false;
        let narrationLoadVersion = 0;
        const activeNarrationAudio = new Map();

        function stopNarrationAudio() {
            activeNarrationAudio.forEach(record => {
                record.audio.pause();
            });
            activeNarrationAudio.clear();
        }

        function syncNarrationAudioPlayback(time, shouldPlay) {
            if (!shouldPlay) {
                if (activeNarrationAudio.size) stopNarrationAudio();
                return;
            }
            const currentFrame = time * FRAME_RATE;
            const activeIds = new Set();
            narrationTimelineItems.forEach(item => {
                const endFrame = item.startFrame + item.durationFrames;
                if (!item.audioFile || currentFrame < item.startFrame ||
                    currentFrame >= endFrame) return;
                activeIds.add(item.id);
                const offsetSeconds = Math.max(
                    0,
                    (currentFrame - item.startFrame) / FRAME_RATE
                );
                let record = activeNarrationAudio.get(item.id);
                if (!record) {
                    const audioUrl = `/${item.audioFile.split('/').map(encodeURIComponent).join('/')}`;
                    const audio = new Audio(audioUrl);
                    audio.preload = 'auto';
                    record = {
                        audio,
                        targetOffset: offsetSeconds,
                        ended: false,
                        started: false,
                        playFailed: false
                    };
                    activeNarrationAudio.set(item.id, record);
                    const startPlayback = () => {
                        if (activeNarrationAudio.get(item.id) !== record ||
                            record.ended || record.started) return;
                        if (Number.isFinite(audio.duration)) {
                            audio.currentTime = Math.min(
                                record.targetOffset,
                                Math.max(0, audio.duration - 0.02)
                            );
                        }
                        record.started = true;
                        audio.play().catch(error => {
                            if (activeNarrationAudio.get(item.id) === record) {
                                record.playFailed = true;
                                reportNarrationError(new Error(
                                    `Audio narasi gagal diputar: ${error.message}`
                                ));
                            }
                        });
                    };
                    audio.addEventListener('loadedmetadata', startPlayback, { once: true });
                    audio.addEventListener('ended', () => {
                        record.ended = true;
                    });
                    audio.addEventListener('error', () => {
                        if (activeNarrationAudio.get(item.id) !== record) return;
                        record.playFailed = true;
                        reportNarrationError(new Error('File audio narasi tidak dapat dimuat.'));
                    }, { once: true });
                    if (audio.readyState >= 1) startPlayback();
                    return;
                }
                record.targetOffset = offsetSeconds;
                const { audio } = record;
                if (audio.readyState >= 1 && !record.ended) {
                    if (Math.abs(audio.currentTime - offsetSeconds) > 0.18) {
                        audio.currentTime = Math.min(
                            offsetSeconds,
                            Math.max(0, audio.duration - 0.02)
                        );
                    }
                    if (audio.paused && !record.playFailed) {
                        audio.play().catch(error => {
                            record.playFailed = true;
                            reportNarrationError(new Error(
                                `Audio narasi gagal diputar: ${error.message}`
                            ));
                        });
                    }
                }
            });
            [...activeNarrationAudio.keys()].forEach(id => {
                if (activeIds.has(id)) return;
                const record = activeNarrationAudio.get(id);
                record.audio.pause();
                activeNarrationAudio.delete(id);
            });
        }

        const keyframePropertyPaths = {};
        const keyframeMap = Object.fromEntries(
            Object.entries(sequenceState.tracksByObject).map(([objectName, objectTracks]) => {
                const pathsByTrackId = new Map(
                    Object.entries(objectTracks.trackIdByPropPath)
                        .map(([path, trackId]) => [trackId, JSON.parse(path)])
                );
                const trackIds = objectName === 'Astronaut'
                    ? Object.entries(objectTracks.trackIdByPropPath)
                        .filter(([propertyPath]) =>
                            propertyPath.startsWith('["position",') ||
                            propertyPath.startsWith('["rotation",')
                        )
                        .map(([, trackId]) => trackId)
                    : Object.keys(objectTracks.trackData);
                keyframePropertyPaths[objectName] = trackIds
                    .map(trackId => pathsByTrackId.get(trackId))
                    .filter(Boolean);
                return [
                    objectName,
                    [...new Set(
                        trackIds.flatMap(trackId =>
                            objectTracks.trackData[trackId].keyframes
                                .map(keyframe => keyframe.position)
                        )
                    )].sort((a, b) => a - b)
                ];
            })
        );

        let allKeyframeTimes = [...new Set(Object.values(keyframeMap).flat())].sort((a, b) => a - b);
        let selectedTimelineKeyframe = null;

        function getKeyframeTracks(objectName) {
            const theatreObject = selectableObjects[objectName] &&
                selectableObjects[objectName].theatreObject;
            if (!theatreObject) return [];
            return (keyframePropertyPaths[objectName] || []).map(propertyPath => {
                const pointer = propertyPath.reduce(
                    (current, key) => current && current[key],
                    theatreObject.props
                );
                return pointer ? { pointer, propertyPath } : null;
            }).filter(Boolean);
        }

        function getKeyframesAtTime(objectName, time) {
            return getKeyframeTracks(objectName).flatMap(track =>
                theatreSheet.sequence.__experimental_getKeyframes(track.pointer)
                    .filter(keyframe => Math.abs(keyframe.position - time) < 0.0001)
                    .map(keyframe => ({ ...track, keyframe }))
            );
        }

        function refreshKeyframeMap() {
            Object.keys(keyframeMap).forEach(objectName => {
                keyframeMap[objectName] = [...new Set(
                    getKeyframeTracks(objectName).flatMap(track =>
                        theatreSheet.sequence.__experimental_getKeyframes(track.pointer)
                            .map(keyframe => keyframe.position)
                    )
                )].sort((a, b) => a - b);
            });
            allKeyframeTimes = [...new Set(Object.values(keyframeMap).flat())]
                .sort((a, b) => a - b);
        }

        function getAstronautAnimationClipDurationFrames(instance, animation) {
            return instance.durationFrames ?? animation.frameSpan;
        }

        function getLastTimelineContentFrame() {
            const lastKeyframeFrame = allKeyframeTimes.reduce(
                (lastFrame, time) => Math.max(lastFrame, Math.ceil(time * FRAME_RATE)),
                0
            );
            const lastClipFrame = astronautAnimationInstances.reduce((lastFrame, instance) => {
                const animation = astronautAnimationLibraryById.get(instance.animationId);
                return animation
                    ? Math.max(
                        lastFrame,
                        instance.startFrame +
                            getAstronautAnimationClipDurationFrames(instance, animation)
                    )
                    : lastFrame;
            }, 0);
            const lastNarrationFrame = narrationTimelineItems.reduce(
                (lastFrame, item) => Math.max(
                    lastFrame,
                    item.startFrame + item.durationFrames
                ),
                0
            );
            return Math.max(
                BASE_TOTAL_FRAMES,
                lastKeyframeFrame,
                lastClipFrame,
                lastNarrationFrame
            );
        }

        function getTimelineExtentFrames() {
            return Math.max(
                1,
                getLastTimelineContentFrame(),
                timelineRangeEndFrame,
                Math.ceil(timelinePosition * FRAME_RATE)
            );
        }

        function updatePlaybackRangeInputs() {
            timelineRangeStartInput.value = String(timelineRangeStartFrame);
            timelineRangeEndInput.value = String(timelineRangeEndFrame);
            timelineRangeEndAutoButton.classList.toggle(
                'text-emerald-200',
                timelineRangeEndFollowsContent
            );
            timelineRangeEndAutoButton.classList.toggle(
                'text-indigo-200/70',
                !timelineRangeEndFollowsContent
            );
            timelineLoopInput.checked = timelineLoopEnabled;
        }

        // 1. Draw the ruler and scale the timeline to its latest item.
        function buildRuler() {
            rulerContainer.innerHTML = '';
            const totalFrames = getTimelineExtentFrames();
            const totalSeconds = totalFrames / FRAME_RATE;
            const intervalSeconds = totalSeconds <= 24
                ? 1
                : totalSeconds <= 120
                    ? 5
                    : totalSeconds <= 600
                        ? 10
                        : 60;
            const intervalFrames = intervalSeconds * FRAME_RATE;
            const tickFrames = [];
            for (let frame = 0; frame < totalFrames; frame += intervalFrames) {
                tickFrames.push(frame);
            }
            if (tickFrames[tickFrames.length - 1] !== totalFrames) {
                tickFrames.push(totalFrames);
            }

            tickFrames.forEach(frame => {
                const seconds = frame / FRAME_RATE;
                const pct = (frame / totalFrames) * 100;
                const tick = document.createElement('div');
                tick.className = 'absolute top-0 bottom-0 flex flex-col items-center pointer-events-none';
                tick.style.left = `${pct}%`;
                tick.style.transform = 'translateX(-50%)';

                tick.innerHTML = `
                    <div class="h-2 w-0.5 bg-white/40"></div>
                    <span class="text-[9px] text-indigo-200/80 font-mono select-none">${seconds.toFixed(seconds % 1 ? 1 : 0)}s</span>
                `;
                rulerContainer.appendChild(tick);
            });

            if (totalSeconds <= 24) {
                for (let seconds = 0.5; seconds < totalSeconds; seconds += 1) {
                    const subTick = document.createElement('div');
                    subTick.className = 'absolute top-0 h-1 w-0.5 bg-white/20 pointer-events-none';
                    subTick.style.left = `${(seconds / totalSeconds) * 100}%`;
                    rulerContainer.appendChild(subTick);
                }
            }
            document.querySelectorAll('.track-lane-grid').forEach(lane => {
                lane.style.backgroundSize =
                    `${timelinePixelsPerFrame * FRAME_RATE}px 100%`;
            });
        }
        buildRuler();

        function selectTimelineKeyframe(objectName, time, diamond) {
            selectedTimelineKeyframe = { objectName, time };
            selectedAstronautAnimationInstanceId = null;
            clearNarrationSelection();
            astronautAnimationUi.remove.disabled = true;
            document.querySelectorAll('.astronaut-animation-clip-selected')
                .forEach(clip => clip.classList.remove('astronaut-animation-clip-selected'));
            document.querySelectorAll('.keyframe-diamond')
                .forEach(marker => {
                    marker.classList.remove('keyframe-diamond-active');
                    marker.setAttribute('aria-pressed', 'false');
                });
            diamond.classList.add('keyframe-diamond-active');
            diamond.setAttribute('aria-pressed', 'true');
                scheduleTimelineSnapshotPublish();
        }

        function getTimelineFrameAtPointer(lane, clientX, totalFrames) {
            const rect = lane.getBoundingClientRect();
            if (rect.width <= 0) return null;
            const offset = Math.max(0, Math.min(rect.width, clientX - rect.left));
            return Math.round(offset / rect.width * totalFrames);
        }

        async function persistTheatreState() {
            const state = studio.createContentOfSaveFile('Cosmic Edutainment 3D');
            const response = await fetch('/api/theatre-state', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(state)
            });
            if (!response.ok) {
                const result = await response.json().catch(() => ({}));
                throw new Error(result.error || `HTTP ${response.status}`);
            }
        }

        let theatreStateSaveTimer = null;
        function scheduleTheatreStatePersistence() {
            clearTimeout(theatreStateSaveTimer);
            theatreStateSaveTimer = setTimeout(() => {
                theatreStateSaveTimer = null;
                persistTheatreState().catch(error => {
                    setAstronautAnimationStatus(
                        `State Theatre gagal disimpan: ${error.message}`,
                        true
                    );
                });
                scheduleTimelineSnapshotPublish();
            }, 250);
        }

        async function moveTimelineKeyframe(objectName, sourceTime, targetTime) {
            if (Math.abs(sourceTime - targetTime) < 0.0001) {
                populateKeyframes();
                return;
            }
            const records = getKeyframesAtTime(objectName, sourceTime);
            if (!records.length) {
                setAstronautAnimationStatus('Keyframe yang dipilih tidak lagi tersedia.', true);
                return;
            }
            const collision = records.some(record =>
                theatreSheet.sequence.__experimental_getKeyframes(record.pointer)
                    .some(keyframe => Math.abs(keyframe.position - targetTime) < 0.0001)
            );
            if (collision) {
                populateKeyframes();
                setAstronautAnimationStatus('Keyframe tidak dapat dipindah ke frame yang sudah terisi.', true);
                return;
            }

            const previousPosition = Math.min(SEQUENCE_DURATION, timelinePosition);
            const wasPlaying = isSequencePlaying;
            if (wasPlaying) setSequencePlaying(false);
            try {
                theatreSheet.sequence.position = targetTime;
                studio.transaction(({ set }) => {
                    records.forEach(({ pointer, keyframe }) => set(pointer, keyframe.value));
                });
                theatreSheet.sequence.position = sourceTime;
                studio.transaction(({ unset }) => {
                    records.forEach(({ pointer }) => unset(pointer));
                });
                theatreSheet.sequence.position = previousPosition;
                refreshKeyframeMap();
                updateTimelineScale();
                populateKeyframes();
                selectedTimelineKeyframe = { objectName, time: targetTime };
                const selectedMarker = [...document.querySelectorAll('.keyframe-diamond')]
                    .find(marker => marker.dataset.object === objectName &&
                        Math.abs(Number(marker.dataset.time) - targetTime) < 0.0001);
                if (selectedMarker) selectTimelineKeyframe(objectName, targetTime, selectedMarker);
                await persistTheatreState();
                setAstronautAnimationStatus(
                    `Keyframe dipindah ke frame ${Math.round(targetTime * FRAME_RATE)}.`
                );
            } catch (error) {
                try {
                    theatreSheet.sequence.position = targetTime;
                    studio.transaction(({ unset }) => {
                        records.forEach(({ pointer }) => unset(pointer));
                    });
                    theatreSheet.sequence.position = sourceTime;
                    studio.transaction(({ set }) => {
                        records.forEach(({ pointer, keyframe }) => set(pointer, keyframe.value));
                    });
                    theatreSheet.sequence.position = previousPosition;
                } catch (rollbackError) {
                    console.error('Gagal mengembalikan keyframe setelah penyimpanan gagal:', rollbackError);
                }
                selectedTimelineKeyframe = { objectName, time: sourceTime };
                refreshKeyframeMap();
                updateTimelineScale();
                populateKeyframes();
                setAstronautAnimationStatus(`Keyframe gagal disimpan: ${error.message}`, true);
            } finally {
                if (wasPlaying) setSequencePlaying(true);
            }
        }

        async function removeSelectedTimelineKeyframe() {
            const selected = selectedTimelineKeyframe;
            if (!selected) return;
            const records = getKeyframesAtTime(selected.objectName, selected.time);
            if (!records.length) {
                selectedTimelineKeyframe = null;
                populateKeyframes();
                setAstronautAnimationStatus('Keyframe yang dipilih tidak lagi tersedia.', true);
                return;
            }
            const previousPosition = Math.min(SEQUENCE_DURATION, timelinePosition);
            const wasPlaying = isSequencePlaying;
            if (wasPlaying) setSequencePlaying(false);
            selectedTimelineKeyframe = null;
            try {
                theatreSheet.sequence.position = selected.time;
                studio.transaction(({ unset }) => {
                    records.forEach(({ pointer }) => unset(pointer));
                });
                theatreSheet.sequence.position = previousPosition;
                refreshKeyframeMap();
                updateTimelineScale();
                populateKeyframes();
                await persistTheatreState();
                setAstronautAnimationStatus(
                    `Keyframe frame ${Math.round(selected.time * FRAME_RATE)} dihapus.`
                );
            } catch (error) {
                try {
                    theatreSheet.sequence.position = selected.time;
                    studio.transaction(({ set }) => {
                        records.forEach(({ pointer, keyframe }) => set(pointer, keyframe.value));
                    });
                    theatreSheet.sequence.position = previousPosition;
                } catch (rollbackError) {
                    console.error('Gagal mengembalikan keyframe setelah penghapusan gagal:', rollbackError);
                }
                selectedTimelineKeyframe = selected;
                refreshKeyframeMap();
                updateTimelineScale();
                populateKeyframes();
                setAstronautAnimationStatus(`Keyframe gagal dihapus: ${error.message}`, true);
            } finally {
                if (wasPlaying) setSequencePlaying(true);
            }
        }

        // 2. Pasang diamond keyframe interaktif pada tiap track lane
        function populateKeyframes() {
            Object.entries(keyframeMap).forEach(([objName, times]) => {
                const lane = document.querySelector(`.track-lane[data-object="${objName}"]`);
                if (!lane) return;
                lane.innerHTML = '';

                times.forEach(t => {
                    const pct = (t * FRAME_RATE / getTimelineExtentFrames()) * 100;
                    const diamond = document.createElement('div');
                    diamond.className = 'keyframe-diamond';
                    diamond.style.left = `${pct}%`;
                    diamond.dataset.object = objName;
                    diamond.dataset.time = String(t);
                    const frame = Math.round(t * FRAME_RATE);
                    diamond.title = `${objName} Keyframe: ${t.toFixed(1)}s (Frame ${frame})`;
                    diamond.tabIndex = 0;
                    diamond.setAttribute('role', 'button');
                    diamond.setAttribute('aria-label', diamond.title);
                    const isSelected = selectedTimelineKeyframe &&
                        selectedTimelineKeyframe.objectName === objName &&
                        Math.abs(selectedTimelineKeyframe.time - t) < 0.0001;
                    diamond.setAttribute('aria-pressed', String(Boolean(isSelected)));
                    if (isSelected) diamond.classList.add('keyframe-diamond-active');
                    diamond.addEventListener('pointerdown', event => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        event.stopPropagation();
                        selectTimelineKeyframe(objName, t, diamond);
                        const totalFrames = getTimelineExtentFrames();
                        const startX = event.clientX;
                        let targetFrame = Math.round(t * FRAME_RATE);
                        let moved = false;
                        const onMove = moveEvent => {
                            const pointerFrame = getTimelineFrameAtPointer(lane, moveEvent.clientX, totalFrames);
                            if (pointerFrame === null) return;
                            if (Math.abs(moveEvent.clientX - startX) > 3) moved = true;
                            if (!moved) return;
                            moveEvent.preventDefault();
                            targetFrame = pointerFrame;
                            diamond.style.left = `${(targetFrame / totalFrames) * 100}%`;
                        };
                        const onUp = () => {
                            window.removeEventListener('pointermove', onMove);
                            window.removeEventListener('pointerup', onUp);
                            window.removeEventListener('pointercancel', onCancel);
                            if (moved) {
                                moveTimelineKeyframe(objName, t, targetFrame / FRAME_RATE);
                            } else {
                                seekTimeline(t);
                            }
                        };
                        const onCancel = () => {
                            window.removeEventListener('pointermove', onMove);
                            window.removeEventListener('pointerup', onUp);
                            window.removeEventListener('pointercancel', onCancel);
                            populateKeyframes();
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                        window.addEventListener('pointercancel', onCancel);
                    });
                    diamond.addEventListener('keydown', event => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        selectTimelineKeyframe(objName, t, diamond);
                        seekTimeline(t);
                    });

                    lane.appendChild(diamond);
                });
            });
            renderAstronautAnimationClips();
        }
        populateKeyframes();

        function bindAudioPreview(clip, item) {
            if (item.kind === 'event' && !item.isLong) {
                clip.addEventListener('click', async event => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (await setAudioEnabled(true)) {
                        chiptuneSfx.playCuePreview(item.sourceId);
                    }
                });
                return;
            }

            let activePointerId = null;
            let pressGeneration = 0;
            let cuePreviewId = null;
            clip.addEventListener('pointerdown', async event => {
                if (event.button !== 0 || activePointerId !== null) return;
                event.preventDefault();
                event.stopPropagation();
                activePointerId = event.pointerId;
                const generation = ++pressGeneration;
                clip.setPointerCapture(event.pointerId);
                if (!await setAudioEnabled(true) ||
                    generation !== pressGeneration ||
                    activePointerId !== event.pointerId) {
                    return;
                }
                if (item.kind === 'layer') {
                    chiptuneSfx.startLayerPreview(item.sourceId);
                } else {
                    cuePreviewId = chiptuneSfx.startCuePreview(item.sourceId);
                }
            });

            const stopPreview = event => {
                event.preventDefault();
                event.stopPropagation();
                if (activePointerId !== event.pointerId) return;
                activePointerId = null;
                pressGeneration++;
                if (item.kind === 'layer') {
                    chiptuneSfx.stopLayerPreview(item.sourceId);
                } else if (cuePreviewId) {
                    chiptuneSfx.stopCuePreview(cuePreviewId);
                    cuePreviewId = null;
                }
            };
            clip.addEventListener('pointerup', stopPreview);
            clip.addEventListener('pointercancel', stopPreview);
            clip.addEventListener('lostpointercapture', stopPreview);
        }

        function clearNarrationSelection() {
            selectedNarrationItemIds.clear();
            narrationTrackRows.querySelectorAll('.narration-bar.selected')
                .forEach(bar => bar.classList.remove('selected'));
        }

        function requireNarrationEditable() {
            if (!narrationTimelineReady) {
                throw new Error('Timeline narasi belum dimuat; gunakan tombol refresh untuk mencoba lagi.');
            }
            if (narrationEditInFlight) {
                throw new Error('Penyimpanan narasi masih berlangsung; coba lagi setelah selesai.');
            }
        }

        function reportNarrationError(error) {
            console.error('Timeline narasi:', error);
            narrationTimelineUi.status.textContent = error.message;
            narrationTimelineUi.status.classList.add('text-red-300');
            const count = document.getElementById('narration-timeline-count');
            if (count) {
                count.textContent = 'Gagal';
                count.title = error.message;
                count.setAttribute('role', 'status');
            }
        }

        function selectNarrationItem(itemId, additive = false) {
            if (itemId && !narrationTimelineItems.some(item => item.id === itemId)) {
                throw new Error('Bar narasi yang dipilih tidak lagi tersedia.');
            }
            if (!additive) selectedNarrationItemIds.clear();
            if (itemId) {
                if (additive && selectedNarrationItemIds.has(itemId)) {
                    selectedNarrationItemIds.delete(itemId);
                } else {
                    selectedNarrationItemIds.add(itemId);
                }
            }
            selectedTimelineKeyframe = null;
            selectedAstronautAnimationInstanceId = null;
            astronautAnimationUi.remove.disabled = true;
            document.querySelectorAll('.keyframe-diamond-active').forEach(marker => {
                marker.classList.remove('keyframe-diamond-active');
                marker.setAttribute('aria-pressed', 'false');
            });
            document.querySelectorAll('.astronaut-animation-clip-selected')
                .forEach(clip => clip.classList.remove('astronaut-animation-clip-selected'));
            narrationTrackRows.querySelectorAll('.narration-bar').forEach(bar => {
                bar.classList.toggle(
                    'selected',
                    selectedNarrationItemIds.has(bar.dataset.narrationId)
                );
            });
            scheduleTimelineSnapshotPublish();
        }

        async function removeSelectedNarrationItems() {
            if (!selectedNarrationItemIds.size) return;
            requireNarrationEditable();
            const previousItems = narrationTimelineItems;
            const removedIds = new Set(selectedNarrationItemIds);
            narrationTimelineItems = narrationTimelineItems.filter(
                item => !removedIds.has(item.id)
            );
            clearNarrationSelection();
            updateTimelineScale();
            try {
                await persistNarrationTimeline();
                removedIds.forEach(id => {
                    const record = activeNarrationAudio.get(id);
                    if (record) {
                        record.audio.pause();
                        activeNarrationAudio.delete(id);
                    }
                });
            } catch (error) {
                narrationTimelineItems = previousItems;
                removedIds.forEach(id => selectedNarrationItemIds.add(id));
                updateTimelineScale();
                narrationTimelineUi.status.textContent = error.message;
                narrationTimelineUi.status.classList.add('text-red-300');
            }
        }

        function copySelectedNarrationItems() {
            const selectedItems = narrationTimelineItems.filter(
                item => selectedNarrationItemIds.has(item.id)
            );
            if (!selectedItems.length) return false;
            const earliestStartFrame = Math.min(...selectedItems.map(item => item.startFrame));
            copiedNarrationItems = selectedItems.map(item => ({
                title: item.title,
                sentenceId: item.sentenceId,
                offsetFrames: item.startFrame - earliestStartFrame,
                durationFrames: item.durationFrames,
                label: item.label,
                text: item.text,
                description: item.description,
                audioFile: item.audioFile,
                durationSeconds: item.durationSeconds,
                speechDurationSeconds: item.speechDurationSeconds,
                frameRate: item.frameRate,
                wordTimings: item.wordTimings
            }));
            copiedAstronautAnimationClip = null;
            updateAstronautAnimationClipboardButtons();
            narrationTimelineUi.status.textContent =
                `${copiedNarrationItems.length} bar narasi disalin; gunakan Ctrl+V untuk menempel.`;
            narrationTimelineUi.status.classList.remove('text-red-300');
            return true;
        }

        async function pasteNarrationItems() {
            if (!copiedNarrationItems.length) return false;
            requireNarrationEditable();
            const playheadFrame = Math.round(timelinePosition * FRAME_RATE);
            const initialCount = narrationTimelineItems.length;
            const previousSelection = new Set(selectedNarrationItemIds);
            const items = copiedNarrationItems.map(item => ({
                id: makeNarrationTimelineId(),
                title: item.title,
                sentenceId: item.sentenceId,
                startFrame: playheadFrame + item.offsetFrames,
                durationFrames: item.durationFrames,
                label: item.label,
                text: item.text,
                description: item.description,
                audioFile: item.audioFile,
                durationSeconds: item.durationSeconds,
                speechDurationSeconds: item.speechDurationSeconds,
                frameRate: item.frameRate,
                wordTimings: item.wordTimings
            }));
            narrationTimelineItems = [...narrationTimelineItems, ...items];
            selectedNarrationItemIds.clear();
            items.forEach(item => selectedNarrationItemIds.add(item.id));
            updateTimelineScale();
            try {
                await persistNarrationTimeline();
                return true;
            } catch (error) {
                narrationTimelineItems.splice(initialCount);
                selectedNarrationItemIds.clear();
                previousSelection.forEach(id => selectedNarrationItemIds.add(id));
                updateTimelineScale();
                narrationTimelineUi.status.textContent = error.message;
                narrationTimelineUi.status.classList.add('text-red-300');
                return false;
            }
        }

        async function applyRemoteNarrationMove(items) {
            requireNarrationEditable();
            const changes = new Map(items.map(item => [item.id, item.startFrame]));
            if ([...changes.keys()].some(id =>
                !narrationTimelineItems.some(item => item.id === id)
            )) {
                throw new Error('Satu atau beberapa bar narasi tidak lagi tersedia.');
            }
            const previousStarts = new Map(
                narrationTimelineItems.map(item => [item.id, item.startFrame])
            );
            narrationTimelineItems.forEach(item => {
                if (changes.has(item.id)) item.startFrame = changes.get(item.id);
            });
            updateTimelineScale();
            try {
                await persistNarrationTimeline();
            } catch (error) {
                narrationTimelineItems.forEach(item => {
                    item.startFrame = previousStarts.get(item.id);
                });
                updateTimelineScale();
                throw error;
            }
        }

        async function duplicateNarrationPlacements(items) {
            requireNarrationEditable();
            const initialCount = narrationTimelineItems.length;
            const previousSelection = new Set(selectedNarrationItemIds);
            const copies = items.map(item => {
                const source = narrationTimelineItems.find(
                    candidate => candidate.title === item.title &&
                        candidate.sentenceId === item.sentenceId
                );
                if (!source) {
                    throw new Error(`Sumber narasi "${item.title}" tidak lagi tersedia di timeline.`);
                }
                return {
                    ...source,
                    id: makeNarrationTimelineId(),
                    startFrame: item.startFrame
                };
            });
            narrationTimelineItems = [...narrationTimelineItems, ...copies];
            selectedNarrationItemIds.clear();
            copies.forEach(item => selectedNarrationItemIds.add(item.id));
            updateTimelineScale();
            try {
                await persistNarrationTimeline();
            } catch (error) {
                narrationTimelineItems.splice(initialCount);
                selectedNarrationItemIds.clear();
                previousSelection.forEach(id => selectedNarrationItemIds.add(id));
                updateTimelineScale();
                throw error;
            }
        }

        function beginNarrationBarDrag(event, button, item, totalFrames) {
            if (event.button !== 0) return;
            try {
                requireNarrationEditable();
            } catch (error) {
                reportNarrationError(error);
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (event.ctrlKey || event.metaKey) return;
            if (!selectedNarrationItemIds.has(item.id)) {
                selectNarrationItem(item.id);
            } else {
                selectedTimelineKeyframe = null;
                selectedAstronautAnimationInstanceId = null;
            }
            const draggedItems = narrationTimelineItems.filter(
                candidate => selectedNarrationItemIds.has(candidate.id)
            );
            const originalStarts = new Map(
                draggedItems.map(candidate => [candidate.id, candidate.startFrame])
            );
            const startX = event.clientX;
            let targetDelta = 0;
            let moved = false;
            button.setPointerCapture(event.pointerId);
            const onMove = moveEvent => {
                if (moveEvent.pointerId !== event.pointerId) return;
                const lane = button.parentElement;
                if (!lane || lane.clientWidth <= 0) return;
                targetDelta = Math.round(
                    (moveEvent.clientX - startX) / lane.clientWidth * totalFrames
                );
                if (Math.abs(moveEvent.clientX - startX) > 3) moved = true;
                if (!moved) return;
                const minStart = Math.min(...originalStarts.values());
                targetDelta = Math.max(-minStart, targetDelta);
                draggedItems.forEach(candidate => {
                    const targetStart = originalStarts.get(candidate.id) + targetDelta;
                    const bar = narrationTrackRows.querySelector(
                        `[data-narration-id="${candidate.id}"]`
                    );
                    if (bar) {
                        bar.style.left = `${targetStart / totalFrames * 100}%`;
                    }
                });
            };
            const finish = async endEvent => {
                if (endEvent.pointerId !== event.pointerId) return;
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', finish);
                window.removeEventListener('pointercancel', cancel);
                button.dataset.suppressClick = moved ? 'true' : '';
                if (!moved || targetDelta === 0) {
                    seekTimeline(item.startFrame / FRAME_RATE);
                    return;
                }
                draggedItems.forEach(candidate => {
                    candidate.startFrame = originalStarts.get(candidate.id) + targetDelta;
                });
                updateTimelineScale();
                try {
                    await persistNarrationTimeline();
                } catch (error) {
                    draggedItems.forEach(candidate => {
                        candidate.startFrame = originalStarts.get(candidate.id);
                    });
                    updateTimelineScale();
                    narrationTimelineUi.status.textContent = error.message;
                    narrationTimelineUi.status.classList.add('text-red-300');
                }
            };
            const cancel = cancelEvent => {
                if (cancelEvent.pointerId !== event.pointerId) return;
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', finish);
                window.removeEventListener('pointercancel', cancel);
                updateTimelineScale();
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', finish);
            window.addEventListener('pointercancel', cancel);
        }

        function populateNarrationTimeline() {
            narrationTrackRows.replaceChildren();
            const totalFrames = getTimelineExtentFrames();
            const allocatedItems = allocateAudioRows(narrationTimelineItems.map(item => ({
                id: item.id,
                startFrame: item.startFrame,
                endFrame: item.startFrame + item.durationFrames
            })));
            const rowCount = Math.max(
                1,
                allocatedItems.reduce((count, item) => Math.max(count, item.row + 1), 0)
            );
            for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
                const row = document.createElement('div');
                row.className = 'audio-track-row';
                const label = document.createElement('div');
                label.className = 'narration-track-label';
                const name = document.createElement('span');
                name.textContent = rowIndex === 0 ? '🎙 Narasi' : `Narasi ${rowIndex + 1}`;
                label.append(name);
                if (rowIndex === 0) {
                    const addButton = document.createElement('button');
                    addButton.id = 'btn-add-narration';
                    addButton.type = 'button';
                    addButton.textContent = '+';
                    addButton.title = 'Tambahkan narasi dari pustaka judul';
                    addButton.setAttribute('aria-label', 'Tambahkan narasi');
                    addButton.addEventListener('click', () => {
                        void openNarrationPicker();
                    });
                    const refreshButton = document.createElement('button');
                    refreshButton.id = 'btn-refresh-narration';
                    refreshButton.type = 'button';
                    refreshButton.textContent = '↻';
                    refreshButton.title = 'Segarkan data narasi dari JSON proyek';
                    refreshButton.setAttribute('aria-label', 'Segarkan narasi');
                    refreshButton.addEventListener('click', () => {
                        void refreshNarrationTimeline();
                    });
                    label.append(addButton, refreshButton);
                    const status = document.createElement('small');
                    status.id = 'narration-timeline-count';
                    status.textContent = `${narrationTimelineItems.length} bar`;
                    label.append(status);
                }

                const lane = document.createElement('div');
                lane.className = 'track-lane-grid relative flex-1 h-full';
                lane.setAttribute('aria-label', `Baris timeline narasi ${rowIndex + 1}`);
                lane.addEventListener('click', event => {
                    if (event.target.closest('.narration-bar')) return;
                    const frame = getTimelineFrameAtPointer(lane, event.clientX, totalFrames);
                    if (frame !== null) seekTimeline(frame / FRAME_RATE);
                });
                const playhead = document.createElement('div');
                playhead.className = 'absolute top-0 bottom-0 w-0.5 bg-pink-500 pointer-events-none z-10';
                playhead.dataset.playhead = 'true';
                lane.append(playhead);

                allocatedItems.filter(item => item.row === rowIndex).forEach(allocated => {
                    const item = narrationTimelineItems.find(
                        candidate => candidate.id === allocated.id
                    );
                    if (!item) return;
                    const bar = document.createElement('button');
                    bar.type = 'button';
                    bar.className = 'narration-bar';
                    bar.dataset.narrationId = item.id;
                    bar.style.left = `${item.startFrame / totalFrames * 100}%`;
                    bar.style.width = `${item.durationFrames / totalFrames * 100}%`;
                    bar.textContent = `${item.title}: ${item.text}`;
                    bar.title =
                        `${item.title} · ${item.text}\n` +
                        `Frame ${item.startFrame}–${item.startFrame + item.durationFrames} ` +
                        `(${item.durationSeconds.toFixed(2)} dtk)\n` +
                        `Arahan animasi: ${item.description || 'belum diisi'}`;
                    bar.setAttribute('aria-label', bar.title.replace(/\n/g, '. '));
                    bar.classList.toggle('selected', selectedNarrationItemIds.has(item.id));
                    bar.addEventListener('pointerdown', event => {
                        beginNarrationBarDrag(event, bar, item, totalFrames);
                    });
                    bar.addEventListener('click', event => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (bar.dataset.suppressClick) {
                            bar.dataset.suppressClick = '';
                            return;
                        }
                        if (event.ctrlKey || event.metaKey) {
                            selectNarrationItem(item.id, true);
                            return;
                        }
                        selectNarrationItem(item.id);
                        seekTimeline(item.startFrame / FRAME_RATE);
                    });
                    lane.appendChild(bar);
                });
                row.append(label, lane);
                narrationTrackRows.appendChild(row);
            }
        }

        function populateAudioTimeline() {
            const threshold = soundCueConfig.longBarThresholdFrames || 12;
            const items = [
                ...soundCueConfig.layers.map(layer => ({
                    id: `layer:${layer.id}`,
                    sourceId: layer.id,
                    kind: 'layer',
                    label: layer.id.replace(/[-_]/g, ' '),
                    startFrame: layer.startFrame,
                    endFrame: layer.endFrame,
                    isLong: true
                })),
                ...soundCueConfig.events.map(event => ({
                    id: `event:${event.id}`,
                    sourceId: event.id,
                    kind: 'event',
                    label: event.id.replace(/[-_]/g, ' '),
                    startFrame: event.frame,
                    endFrame: event.frame + event.durationFrames,
                    isLong: event.durationFrames >= threshold
                }))
            ];
            const allocatedItems = allocateAudioRows(items);
            const rowCount = allocatedItems.reduce(
                (count, item) => Math.max(count, item.row + 1),
                0
            );
            const totalFrames = getTimelineExtentFrames();
            audioTrackRows.replaceChildren();

            for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
                const row = document.createElement('div');
                row.className = 'audio-track-row';

                const label = document.createElement('div');
                label.className = 'w-36 flex-shrink-0 flex items-center gap-1.5 font-bold text-cyan-200 text-[10px]';
                label.textContent = `🔊 Audio ${rowIndex + 1}`;
                label.title = `Baris audio ${rowIndex + 1}`;

                const lane = document.createElement('div');
                lane.className = 'track-lane-grid relative flex-1 h-full';
                lane.setAttribute('aria-label', `Baris audio ${rowIndex + 1}`);

                allocatedItems.filter(item => item.row === rowIndex).forEach(item => {
                    const clip = document.createElement('button');
                    clip.type = 'button';
                    clip.className = item.kind === 'layer'
                        ? 'audio-cue-bar audio-cue-layer-bar'
                        : item.isLong
                            ? 'audio-cue-bar audio-cue-event-bar'
                            : 'audio-cue-marker';
                    const leftPercent = item.startFrame / totalFrames * 100;
                    clip.style.left = `${leftPercent}%`;
                    if (item.isLong) {
                        clip.style.width =
                            `${(item.endFrame - item.startFrame) / totalFrames * 100}%`;
                        clip.textContent = item.label;
                    }
                    const endFrame = item.endFrame;
                    const interaction = item.isLong
                        ? 'Tahan klik kiri untuk preview; lepaskan untuk berhenti'
                        : 'Klik untuk memutar';
                    clip.title =
                        `${item.label} · frame ${item.startFrame}–${endFrame} · ${interaction}`;
                    clip.setAttribute('aria-label', `Preview audio ${clip.title}`);
                    bindAudioPreview(clip, item);
                    lane.appendChild(clip);
                });

                row.append(label, lane);
                audioTrackRows.appendChild(row);
            }
            populateNarrationTimeline();
        }

        function createTimelineSyncSnapshot() {
            const audioItems = [
                ...soundCueConfig.layers.map(layer => ({
                    id: `layer:${layer.id}`,
                    sourceId: layer.id,
                    kind: 'layer',
                    label: layer.id.replace(/[-_]/g, ' '),
                    startFrame: layer.startFrame,
                    endFrame: layer.endFrame,
                    isLong: true
                })),
                ...soundCueConfig.events.map(event => ({
                    id: `event:${event.id}`,
                    sourceId: event.id,
                    kind: 'event',
                    label: event.id.replace(/[-_]/g, ' '),
                    startFrame: event.frame,
                    endFrame: event.frame + event.durationFrames,
                    isLong: event.durationFrames >=
                        (soundCueConfig.longBarThresholdFrames || 12)
                }))
            ];
            return {
                frameRate: FRAME_RATE,
                totalFrames: getTimelineExtentFrames(),
                positionFrame: timelinePosition * FRAME_RATE,
                playing: isSequencePlaying,
                rangeStartFrame: timelineRangeStartFrame,
                rangeEndFrame: timelineRangeEndFrame,
                rangeEndFollowsContent: timelineRangeEndFollowsContent,
                loopEnabled: timelineLoopEnabled,
                selectedKeyframe: selectedTimelineKeyframe,
                selectedClipId: selectedAstronautAnimationInstanceId,
                tracks: Object.entries(keyframeMap).map(([name, times]) => ({
                    name,
                    keyframes: times.map(time => ({ time }))
                })),
                clips: astronautAnimationInstances.map(instance => {
                    const animation = astronautAnimationLibraryById.get(instance.animationId);
                    return {
                        ...instance,
                        name: animation?.name || instance.animationId,
                        frameSpan: animation?.frameSpan || 1,
                        durationFrames: animation
                            ? getAstronautAnimationClipDurationFrames(instance, animation)
                            : 1
                    };
                }),
                animations: astronautAnimationLibrary.map(
                    ({ id, name, frameSpan }) => ({ id, name, frameSpan })
                ),
                audioItems: allocateAudioRows(audioItems),
                narrationItems: narrationTimelineItems.map(item => ({
                    id: item.id,
                    title: item.title,
                    sentenceId: item.sentenceId,
                    startFrame: item.startFrame,
                    durationFrames: item.durationFrames,
                    label: item.text.slice(0, 120),
                    description: item.description.slice(0, 240),
                    audioFile: item.audioFile
                })),
                selectedNarrationItemIds: [...selectedNarrationItemIds],
                narrationProjects: narrationLibrary.map(project => ({
                    title: project.title,
                    audioCount: project.sentences.length
                }))
            };
        }

        async function publishTimelineSnapshot() {
            if (timelinePublishInFlight) {
                timelinePublishPending = true;
                return;
            }
            timelinePublishInFlight = true;
            try {
                const response = await fetch('/api/timeline-sync', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        kind: 'state',
                        payload: createTimelineSyncSnapshot()
                    })
                });
                if (!response.ok) {
                    const result = await response.json();
                    throw new Error(result.error || `HTTP ${response.status}`);
                }
                timelinePublishErrorReported = false;
            } catch (error) {
                if (!timelinePublishErrorReported) {
                    console.error('Gagal menyinkronkan timeline ke tampilan terpisah:', error);
                    timelinePublishErrorReported = true;
                }
            } finally {
                timelinePublishInFlight = false;
                if (timelinePublishPending) {
                    timelinePublishPending = false;
                    scheduleTimelineSnapshotPublish();
                }
            }
        }

        function scheduleTimelineSnapshotPublish() {
            if (timelinePublishTimer !== null) return;
            timelinePublishTimer = setTimeout(() => {
                timelinePublishTimer = null;
                void publishTimelineSnapshot();
            }, 100);
        }

        async function readNarrationApiResponse(response, action) {
            const text = await response.text();
            let result;
            try {
                result = text ? JSON.parse(text) : {};
            } catch {
                throw new Error(`${action}: respons server bukan JSON (HTTP ${response.status}).`);
            }
            if (!response.ok) {
                throw new Error(result.error || `${action} gagal (HTTP ${response.status}).`);
            }
            return result;
        }

        async function loadNarrationTimeline(refresh = false) {
            const loadVersion = ++narrationLoadVersion;
            const response = await fetch(
                `/api/narasi/timeline${refresh ? '?refresh=1' : ''}`
            );
            const store = await readNarrationApiResponse(response, 'Memuat timeline narasi');
            if (loadVersion !== narrationLoadVersion) return narrationTimelineItems;
            narrationTimelineItems = store.items;
            narrationTimelineReady = true;
            [...selectedNarrationItemIds].forEach(id => {
                if (!narrationTimelineItems.some(item => item.id === id)) {
                    selectedNarrationItemIds.delete(id);
                }
            });
            updateTimelineScale();
            return narrationTimelineItems;
        }

        function persistNarrationTimeline() {
            requireNarrationEditable();
            narrationEditInFlight = true;
            const store = {
                version: 1,
                items: narrationTimelineItems.map(
                    ({ id, title, sentenceId, startFrame }) => ({
                        id, title, sentenceId, startFrame
                    })
                )
            };
            const save = async () => {
                const response = await fetch('/api/narasi/timeline', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(store)
                });
                const result = await readNarrationApiResponse(response, 'Menyimpan timeline narasi');
                narrationTimelineItems = result.items;
                updateTimelineScale();
            };
            narrationTimelineSaveQueue = narrationTimelineSaveQueue
                .catch(() => {})
                .then(save)
                .finally(() => { narrationEditInFlight = false; });
            return narrationTimelineSaveQueue;
        }

        function makeNarrationTimelineId() {
            const id = typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
            return `narration-${id}`;
        }

        async function loadNarrationLibrary() {
            const response = await fetch('/api/narasi/list');
            const result = await readNarrationApiResponse(response, 'Memuat pustaka narasi');
            narrationLibrary = result.projects;
            scheduleTimelineSnapshotPublish();
            return narrationLibrary;
        }

        async function insertNarrationProject(
            project,
            insertFrame = Math.round(timelinePosition * FRAME_RATE)
        ) {
            requireNarrationEditable();
            if (!project || !Array.isArray(project.sentences) ||
                project.sentences.length === 0) {
                narrationTimelineUi.status.textContent =
                    'Judul ini belum memiliki MP3 yang siap dimasukkan.';
                throw new Error(narrationTimelineUi.status.textContent);
            }
            const initialCount = narrationTimelineItems.length;
            const previousSelection = new Set(selectedNarrationItemIds);
            let startFrame = insertFrame;
            const addedItems = project.sentences.map(sentence => {
                const durationFrames = Math.max(
                    1,
                    Math.ceil(sentence.durationSeconds * FRAME_RATE)
                );
                const item = {
                    id: makeNarrationTimelineId(),
                    title: project.title,
                    sentenceId: sentence.id,
                    startFrame,
                    durationFrames,
                    label: sentence.text,
                    text: sentence.text,
                    description: sentence.description || '',
                    audioFile: sentence.audioFile,
                    durationSeconds: sentence.durationSeconds,
                    speechDurationSeconds: sentence.speechDurationSeconds,
                    frameRate: sentence.frameRate || FRAME_RATE,
                    wordTimings: sentence.wordTimings || []
                };
                startFrame += durationFrames;
                return item;
            });
            narrationTimelineItems = [...narrationTimelineItems, ...addedItems];
            selectedNarrationItemIds.clear();
            addedItems.forEach(item => selectedNarrationItemIds.add(item.id));
            narrationTimelineUi.status.textContent = 'Menyimpan bar narasi...';
            try {
                await persistNarrationTimeline();
                narrationTimelineUi.status.textContent =
                    `${addedItems.length} MP3 ditambahkan berurutan dari frame ${addedItems[0].startFrame}.`;
                scheduleTimelineSnapshotPublish();
            } catch (error) {
                narrationTimelineItems.splice(initialCount);
                selectedNarrationItemIds.clear();
                previousSelection.forEach(id => selectedNarrationItemIds.add(id));
                updateTimelineScale();
                narrationTimelineUi.status.textContent = error.message;
                narrationTimelineUi.status.classList.add('text-red-300');
                throw error;
            }
            if (narrationTimelineUi.picker.open) narrationTimelineUi.picker.close();
        }

        async function openNarrationPicker() {
            narrationTimelineUi.frame.textContent =
                `Kalimat disusun berurutan mulai frame ${Math.round(timelinePosition * FRAME_RATE)}.`;
            narrationTimelineUi.status.classList.remove('text-red-300');
            narrationTimelineUi.status.textContent = 'Memuat pustaka narasi...';
            narrationTimelineUi.projectList.replaceChildren();
            narrationTimelineUi.picker.showModal();
            try {
                const projects = await loadNarrationLibrary();
                narrationTimelineUi.projectList.replaceChildren();
                projects.forEach(project => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'narration-project-option';
                    const title = document.createElement('span');
                    title.textContent = project.title;
                    const details = document.createElement('small');
                    details.textContent = `${project.sentences.length} MP3 siap · klik untuk menyisipkan semua kalimat`;
                    button.append(title, details);
                    button.disabled = project.sentences.length === 0;
                    button.addEventListener('click', () => {
                        void insertNarrationProject(project).catch(error => {
                            console.error('Gagal menambahkan narasi:', error);
                        });
                    });
                    narrationTimelineUi.projectList.append(button);
                });
                narrationTimelineUi.status.textContent = projects.length
                    ? 'Pilih judul untuk menyisipkan audio ke timeline.'
                    : 'Belum ada JSON narasi tersimpan.';
            } catch (error) {
                narrationTimelineUi.status.textContent = error.message;
                narrationTimelineUi.status.classList.add('text-red-300');
            }
        }

        async function refreshNarrationTimeline() {
            const refreshButton = document.getElementById('btn-refresh-narration');
            if (narrationEditInFlight) {
                reportNarrationError(new Error('Penyimpanan narasi masih berlangsung; coba refresh lagi.'));
                return;
            }
            narrationEditInFlight = true;
            refreshButton.disabled = true;
            try {
                const previousCount = narrationTimelineItems.length;
                await loadNarrationTimeline(true);
                const droppedCount = previousCount - narrationTimelineItems.length;
                narrationTimelineUi.status.textContent = droppedCount > 0
                    ? `Data diperbarui; ${droppedCount} item tanpa sumber audio dihapus.`
                    : `${narrationTimelineItems.length} bar narasi disegarkan dari JSON judulnya.`;
                narrationTimelineUi.status.classList.remove('text-red-300');
            } catch (error) {
                narrationTimelineUi.status.textContent = error.message;
                narrationTimelineUi.status.classList.add('text-red-300');
            } finally {
                narrationEditInFlight = false;
                refreshButton.disabled = false;
            }
        }

        function updateTimelineScale() {
            timelinePixelsPerFrame = Math.max(
                (timelineTracksArea.clientWidth - TIMELINE_LABEL_WIDTH) / BASE_TOTAL_FRAMES,
                (760 - TIMELINE_LABEL_WIDTH) / BASE_TOTAL_FRAMES
            );
            if (timelineRangeEndFollowsContent) {
                timelineRangeEndFrame = getLastTimelineContentFrame();
                timelineRangeStartFrame = Math.min(
                    timelineRangeStartFrame,
                    timelineRangeEndFrame - 1
                );
                if (timelinePosition > timelineRangeEndFrame / FRAME_RATE) {
                    timelinePosition = timelineRangeEndFrame / FRAME_RATE;
                    const theatreTime = Math.min(SEQUENCE_DURATION, timelinePosition);
                    if (Math.abs(theatreSheet.sequence.position - theatreTime) > 0.0001) {
                        theatreSheet.sequence.position = theatreTime;
                    }
                    applyAstronautAnimationAtTime(timelinePosition);
                }
            }
            const extentFrames = getTimelineExtentFrames();
            timelineContent.style.width =
                `${Math.ceil(Math.max(760, TIMELINE_LABEL_WIDTH + timelinePixelsPerFrame * extentFrames))}px`;
            buildRuler();
            populateKeyframes();
            populateAudioTimeline();
            scheduleTimelineSnapshotPublish();
            updatePlaybackRangeInputs();
            requestAnimationFrame(() => {
                measureTimelineGeometry();
                updatePlayheadUI(timelinePosition);
            });
        }
        void loadNarrationTimeline(false).catch(error => {
            console.error('Gagal memuat layer narasi timeline:', error);
            narrationTimelineUi.status.textContent = error.message;
            narrationTimelineUi.status.classList.add('text-red-300');
            const count = document.getElementById('narration-timeline-count');
            if (count) {
                count.textContent = 'Gagal dimuat';
                count.title = error.message;
                count.setAttribute('role', 'status');
            }
        });
        updateTimelineScale();

        function setAstronautAnimationStatus(message, isError = false) {
            astronautAnimationUi.status.textContent = message;
            astronautAnimationUi.status.classList.toggle('text-red-300', isError);
            astronautAnimationUi.status.classList.toggle('text-pink-100/80', !isError);
        }

        function setAstronautAnimationPickerStatus(message, isError = false) {
            astronautAnimationUi.pickerStatus.textContent = message;
            astronautAnimationUi.pickerStatus.classList.toggle('text-red-300', isError);
            astronautAnimationUi.pickerStatus.classList.toggle('text-indigo-200', !isError);
        }

        function updateAstronautAnimationClipboardButtons() {
            astronautAnimationUi.copy.disabled = !astronautAnimationInstances.some(
                instance => instance.id === selectedAstronautAnimationInstanceId
            );
            astronautAnimationUi.paste.disabled =
                !copiedAstronautAnimationClip || isPastingAstronautAnimationClip;
        }

        function prepareAstronautAnimation(animation) {
            if (!animation || typeof animation.name !== 'string' ||
                !Number.isFinite(animation.duration) || animation.duration < 0 ||
                !Number.isInteger(animation.fps) || animation.fps < 1 ||
                !Array.isArray(animation.keyframes) || !animation.keyframes.length) {
                throw new Error('Data animasi Astronot tidak valid.');
            }

            const sourceLengths = animation.boneLengths;
            if (sourceLengths) {
                const sourceBoneIds = Object.keys(sourceLengths)
                    .filter(id => id !== 'height')
                    .sort();
                const targetBoneIds = Object.keys(astronautAnimationBoneLengths)
                    .filter(id => id !== 'height')
                    .sort();
                if (sourceBoneIds.length !== targetBoneIds.length ||
                    sourceBoneIds.some((id, index) => id !== targetBoneIds[index])) {
                    throw new Error(`Rig animasi "${animation.name}" tidak cocok dengan Astronot Chibi.`);
                }
            }

            const rigCorrections = {};
            const correctionEntries = animation.rigCorrections || {};
            if (typeof correctionEntries !== 'object' || Array.isArray(correctionEntries)) {
                throw new Error(`Koreksi rig pada "${animation.name}" tidak valid.`);
            }
            Object.entries(correctionEntries).forEach(([sourceGroupId, correction]) => {
                const group = astronautAnimationGroupById.get(sourceGroupId) ||
                    astronautAnimationGroupByLegacyId.get(sourceGroupId);
                if (!correction || typeof correction !== 'object' || Array.isArray(correction)) {
                    throw new Error(
                        `Koreksi rig "${sourceGroupId}" pada "${animation.name}" tidak valid.`
                    );
                }
                const rotation = correction && correction.rotation || [0, 0, 0];
                const position = correction && correction.position || [0, 0, 0];
                const lengthScale = correction && correction.lengthScale !== undefined
                    ? correction.lengthScale
                    : 100;
                if (!group || !Array.isArray(rotation) || rotation.length !== 3 ||
                    !rotation.every(value => Number.isFinite(value) &&
                        value >= -3600 && value <= 3600) ||
                    !Array.isArray(position) || position.length !== 3 ||
                    !position.every(value => Number.isFinite(value) &&
                        value >= -1000 && value <= 1000) ||
                    !Number.isFinite(lengthScale) || lengthScale < 10 || lengthScale > 300) {
                    throw new Error(
                        `Koreksi rig "${sourceGroupId}" pada "${animation.name}" tidak valid.`
                    );
                }
                rigCorrections[group.id] = {
                    rotation: [...rotation],
                    position: [...position],
                    lengthScale
                };
            });

            const samplesByGroup = new Map(
                astronautAnimationGroups
                    .filter(group => group.id !== 'root')
                    .map(group => [group.id, { position: [], quaternion: [] }])
            );
            animation.keyframes.forEach(keyframe => {
                if (!keyframe || !Number.isFinite(keyframe.time) ||
                    !keyframe.pose || typeof keyframe.pose !== 'object') {
                    throw new Error(`Keyframe pada animasi "${animation.name}" tidak valid.`);
                }
                Object.entries(keyframe.pose).forEach(([sourceGroupId, transform]) => {
                    if (sourceGroupId === 'root') return;
                    const group = astronautAnimationGroupById.get(sourceGroupId) ||
                        astronautAnimationGroupByLegacyId.get(sourceGroupId);
                    if (!group || group.id === 'root') {
                        throw new Error(
                            `Rig "${sourceGroupId}" pada "${animation.name}" tidak ditemukan di Astronot Chibi.`
                        );
                    }
                    const samples = samplesByGroup.get(group.id);
                    ['position', 'quaternion'].forEach(property => {
                        const values = transform[property];
                        if (values === undefined) return;
                        const expectedLength = property === 'position' ? 3 : 4;
                        if (!Array.isArray(values) || values.length !== expectedLength ||
                            !values.every(Number.isFinite)) {
                            throw new Error(
                                `Transform ${property} pada "${animation.name}" tidak valid.`
                            );
                        }
                        let adjustedValues = [...values];
                        if (property === 'position' && sourceLengths) {
                            const lengthKey = group.positionLengthKey || 'height';
                            const sourceLength = sourceLengths[lengthKey];
                            const targetLength = astronautAnimationBoneLengths[lengthKey];
                            if (!Number.isFinite(sourceLength) || sourceLength <= 0 ||
                                !Number.isFinite(targetLength) || targetLength <= 0) {
                                throw new Error(
                                    `Panjang tulang "${lengthKey}" tidak tersedia pada "${animation.name}".`
                                );
                            }
                            const ratio = targetLength / sourceLength;
                            adjustedValues = adjustedValues.map(value => value * ratio);
                        }
                        samples[property].push({
                            time: keyframe.time,
                            values: adjustedValues
                        });
                    });
                });
            });

            return {
                id: animation.id,
                name: animation.name,
                duration: animation.duration,
                frameSpan: Math.max(
                    1,
                    Math.ceil(animation.duration * FRAME_RATE - 1e-8) + 1
                ),
                samplesByGroup,
                rigCorrections
            };
        }

        function sampleAstronautAnimationTrack(samples, time, property) {
            if (!samples.length) return null;
            let low = 0;
            let high = samples.length;
            while (low < high) {
                const middle = (low + high) >> 1;
                if (samples[middle].time <= time) low = middle + 1;
                else high = middle;
            }
            const first = samples[Math.max(0, low - 1)];
            const second = samples[Math.min(samples.length - 1, low)];
            const span = second.time - first.time;
            const amount = span > 0
                ? THREE.MathUtils.clamp((time - first.time) / span, 0, 1)
                : 0;
            if (property === 'quaternion') {
                return new THREE.Quaternion(...first.values)
                    .slerp(new THREE.Quaternion(...second.values), amount)
                    .normalize()
                    .toArray();
            }
            return first.values.map((value, index) =>
                value + (second.values[index] - value) * amount
            );
        }

        function getAstronautRestPose() {
            const pose = new Map();
            astronautAnimationGroups.forEach(group => {
                if (group.id === 'root') return;
                const restPose = astronautRigRestPose.get(group.id);
                pose.set(group.id, {
                    position: restPose.position.toArray(),
                    quaternion: restPose.quaternion.toArray(),
                    scale: restPose.scale.toArray()
                });
            });
            return pose;
        }

        function getAstronautAnimationPose(animation, localTime) {
            const pose = getAstronautRestPose();
            animation.samplesByGroup.forEach((samples, groupId) => {
                const groupPose = pose.get(groupId);
                if (!groupPose) return;
                const position = sampleAstronautAnimationTrack(
                    samples.position,
                    localTime,
                    'position'
                );
                if (position) groupPose.position = position;
                const quaternion = sampleAstronautAnimationTrack(
                    samples.quaternion,
                    localTime,
                    'quaternion'
                );
                if (quaternion) groupPose.quaternion = quaternion;
            });
            return pose;
        }

        function blendAstronautAnimationPoses(fromPose, toPose, amount) {
            const blendedPose = new Map();
            fromPose.forEach((fromGroupPose, groupId) => {
                const toGroupPose = toPose.get(groupId);
                if (!toGroupPose) return;
                const quaternion = new THREE.Quaternion(...fromGroupPose.quaternion)
                    .slerp(new THREE.Quaternion(...toGroupPose.quaternion), amount)
                    .normalize()
                    .toArray();
                blendedPose.set(groupId, {
                    position: fromGroupPose.position.map((value, index) =>
                        value + (toGroupPose.position[index] - value) * amount
                    ),
                    quaternion,
                    scale: fromGroupPose.scale.map((value, index) =>
                        value + (toGroupPose.scale[index] - value) * amount
                    )
                });
            });
            return blendedPose;
        }

        function astronautCorrectionQuaternion(rotation) {
            const radians = rotation.map(THREE.MathUtils.degToRad);
            return new THREE.Quaternion().setFromEuler(
                new THREE.Euler(radians[0], radians[1], radians[2], 'XYZ')
            );
        }

        function astronautCorrectionOffsetToParent(group, positionCm) {
            const root = astronautObj.group;
            root.updateMatrixWorld(true);
            const rootOrigin = root.getWorldPosition(new THREE.Vector3());
            const worldOffset = root.localToWorld(
                new THREE.Vector3(...positionCm).multiplyScalar(0.01)
            ).sub(rootOrigin);
            const parent = group.object.parent;
            if (!parent) return worldOffset;
            parent.updateMatrixWorld(true);
            const parentOrigin = parent.getWorldPosition(new THREE.Vector3());
            return parent.worldToLocal(parentOrigin.add(worldOffset));
        }

        function blendAstronautRigCorrections(fromCorrections, toCorrections, amount) {
            const corrections = {};
            const fromMap = fromCorrections || {};
            const toMap = toCorrections || {};
            const groupIds = new Set([
                ...Object.keys(fromMap),
                ...Object.keys(toMap)
            ]);
            groupIds.forEach(groupId => {
                const from = fromMap[groupId] || {
                    rotation: [0, 0, 0],
                    position: [0, 0, 0],
                    lengthScale: 100
                };
                const to = toMap[groupId] || {
                    rotation: [0, 0, 0],
                    position: [0, 0, 0],
                    lengthScale: 100
                };
                const rotation = astronautCorrectionQuaternion(from.rotation)
                    .slerp(astronautCorrectionQuaternion(to.rotation), amount);
                const euler = new THREE.Euler().setFromQuaternion(rotation, 'XYZ');
                corrections[groupId] = {
                    rotation: [
                        THREE.MathUtils.radToDeg(euler.x),
                        THREE.MathUtils.radToDeg(euler.y),
                        THREE.MathUtils.radToDeg(euler.z)
                    ],
                    position: from.position.map((value, index) =>
                        value + (to.position[index] - value) * amount
                    ),
                    lengthScale: from.lengthScale +
                        (to.lengthScale - from.lengthScale) * amount
                };
            });
            return corrections;
        }

        function applyAstronautAnimationPose(pose, rigCorrections = {}) {
            astronautObj.group.position.copy(astronautTheatreBasePose.position);
            astronautObj.group.quaternion.copy(astronautTheatreBasePose.quaternion);
            astronautObj.group.scale.copy(astronautTheatreBasePose.scale);
            pose.forEach((groupPose, groupId) => {
                const group = astronautAnimationGroupById.get(groupId);
                if (!group) return;
                group.object.position.fromArray(groupPose.position);
                group.object.quaternion.fromArray(groupPose.quaternion).normalize();
                group.object.scale.fromArray(groupPose.scale);
            });
            astronautObj.group.updateMatrixWorld(true);
            astronautAnimationCorrectionOrder.forEach(group => {
                const correction = rigCorrections[group.id];
                if (!correction) return;
                group.object.position.add(
                    astronautCorrectionOffsetToParent(group, correction.position)
                );
                group.object.quaternion
                    .multiply(astronautCorrectionQuaternion(correction.rotation))
                    .normalize();
                const scale = group.object.scale.clone();
                const scaleFactor = correction.lengthScale / 100;
                if (group.lengthAxis === 'all') {
                    scale.multiplyScalar(scaleFactor);
                } else {
                    scale[group.lengthAxis || 'y'] *= scaleFactor;
                }
                group.object.scale.copy(scale);
                astronautObj.group.updateMatrixWorld(true);
            });
        }

        function getAstronautClipPose(instance, time) {
            const animation = astronautAnimationLibraryById.get(instance.animationId);
            if (!animation) return null;
            const lastClipFrame = getAstronautAnimationClipDurationFrames(
                instance,
                animation
            ) - 1;
            const localTime = Math.min(
                animation.duration,
                lastClipFrame / FRAME_RATE,
                Math.max(0, time - instance.startFrame / FRAME_RATE)
            );
            return {
                pose: getAstronautAnimationPose(animation, localTime),
                rigCorrections: animation.rigCorrections
            };
        }

        function applyAstronautAnimationAtTime(time) {
            const transitionDuration = Math.min(8 / FRAME_RATE, 0.25);
            const timeInFrames = time * FRAME_RATE;
            const nextClipIndex = astronautAnimationInstances.findIndex(
                instance => instance.startFrame / FRAME_RATE > time
            );

            if (nextClipIndex >= 0) {
                const nextClip = astronautAnimationInstances[nextClipIndex];
                const nextClipStart = nextClip.startFrame / FRAME_RATE;
                const transitionStart = Math.max(0, nextClipStart - transitionDuration);
                if (time >= transitionStart && time < nextClipStart) {
                    const previousClip = astronautAnimationInstances[nextClipIndex - 1];
                    const fromClipPose = previousClip
                        ? getAstronautClipPose(previousClip, time)
                        : { pose: getAstronautRestPose(), rigCorrections: {} };
                    const toClipPose = getAstronautClipPose(nextClip, nextClipStart);
                    if (fromClipPose && toClipPose) {
                        const transitionLength = nextClipStart - transitionStart;
                        const amount = transitionLength > 0
                            ? THREE.MathUtils.clamp(
                                (time - transitionStart) / transitionLength,
                                0,
                                1
                            )
                            : 1;
                        applyAstronautAnimationPose(
                            blendAstronautAnimationPoses(
                                fromClipPose.pose,
                                toClipPose.pose,
                                amount
                            ),
                            blendAstronautRigCorrections(
                                fromClipPose.rigCorrections,
                                toClipPose.rigCorrections,
                                amount
                            )
                        );
                        return;
                    }
                }
            }

            const activeClipIndex = astronautAnimationInstances.findIndex(instance => {
                const animation = astronautAnimationLibraryById.get(instance.animationId);
                return animation &&
                    timeInFrames >= instance.startFrame &&
                    timeInFrames < instance.startFrame +
                        getAstronautAnimationClipDurationFrames(instance, animation);
            });
            if (activeClipIndex >= 0) {
                const instance = astronautAnimationInstances[activeClipIndex];
                const clipPose = getAstronautClipPose(instance, time);
                if (clipPose) {
                    applyAstronautAnimationPose(clipPose.pose, clipPose.rigCorrections);
                    return;
                }
            }

            const previousClip = astronautAnimationInstances
                .slice()
                .reverse()
                .find(instance => instance.startFrame / FRAME_RATE <= time);
            if (previousClip) {
                const previousAnimation = astronautAnimationLibraryById.get(
                    previousClip.animationId
                );
                const previousClipEnd = previousClip.startFrame +
                    getAstronautAnimationClipDurationFrames(
                        previousClip,
                        previousAnimation
                    );
                const hasLaterClip = astronautAnimationInstances.some(
                    instance => instance.startFrame > previousClip.startFrame
                );
                if (!hasLaterClip && timeInFrames >= previousClipEnd) return;
            }
            const clipPose = previousClip
                ? getAstronautClipPose(previousClip, time)
                : { pose: getAstronautRestPose(), rigCorrections: {} };
            if (clipPose) {
                applyAstronautAnimationPose(clipPose.pose, clipPose.rigCorrections);
            }
        }

        function renderAstronautAnimationClips() {
            const lane = document.querySelector('.track-lane[data-object="Astronaut"]');
            if (!lane) return;
            lane.querySelectorAll('.astronaut-animation-clip').forEach(clip => clip.remove());
            astronautAnimationInstances.forEach(instance => {
                const animation = astronautAnimationLibraryById.get(instance.animationId);
                if (!animation) return;
                const clip = document.createElement('button');
                clip.type = 'button';
                clip.className = 'astronaut-animation-clip';
                if (instance.id === selectedAstronautAnimationInstanceId) {
                    clip.classList.add('astronaut-animation-clip-selected');
                }
                const timelineFrames = getTimelineExtentFrames();
                const durationFrames = getAstronautAnimationClipDurationFrames(
                    instance,
                    animation
                );
                clip.style.left = `${(instance.startFrame / timelineFrames) * 100}%`;
                clip.style.width = `${(durationFrames / timelineFrames) * 100}%`;
                clip.textContent = animation.name;
                clip.title = `${animation.name} — frame ${instance.startFrame}–${instance.startFrame + durationFrames} (${durationFrames}/${animation.frameSpan} frame); tarik tepi kanan untuk mengubah durasi`;
                clip.setAttribute('aria-label', clip.title);
                const resizeHandle = document.createElement('span');
                resizeHandle.className = 'astronaut-animation-clip-resize-handle';
                resizeHandle.setAttribute('aria-hidden', 'true');
                clip.appendChild(resizeHandle);
                clip.addEventListener('pointerdown', event => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    event.stopPropagation();
                    selectedTimelineKeyframe = null;
                    document.querySelectorAll('.keyframe-diamond-active')
                        .forEach(marker => {
                            marker.classList.remove('keyframe-diamond-active');
                            marker.setAttribute('aria-pressed', 'false');
                        });
                    selectedAstronautAnimationInstanceId = instance.id;
                    clearNarrationSelection();
                    astronautAnimationUi.remove.disabled = false;
                    updateAstronautAnimationClipboardButtons();
                    lane.querySelectorAll('.astronaut-animation-clip')
                        .forEach(item => item.classList.toggle(
                            'astronaut-animation-clip-selected',
                            item === clip
                        ));
                    const startX = event.clientX;
                    const startFrame = instance.startFrame;
                    const startDurationFrames = durationFrames;
                    const isResizing = event.target.closest(
                        '.astronaut-animation-clip-resize-handle'
                    ) !== null;
                    const totalFrames = getTimelineExtentFrames();
                    const nextClipStart = astronautAnimationInstances
                        .filter(other => other.id !== instance.id &&
                            other.startFrame > instance.startFrame)
                        .reduce(
                            (nearest, other) => Math.min(nearest, other.startFrame),
                            Number.POSITIVE_INFINITY
                        );
                    const maxDurationFrames = Math.min(
                        animation.frameSpan,
                        Number.isFinite(nextClipStart)
                            ? nextClipStart - instance.startFrame
                            : animation.frameSpan
                    );
                    let targetFrame = startFrame;
                    let targetDurationFrames = startDurationFrames;
                    let moved = false;
                    if (isResizing) clip.classList.add('astronaut-animation-clip-resizing');
                    const onMove = moveEvent => {
                        const rect = lane.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        if (Math.abs(moveEvent.clientX - startX) > 3) moved = true;
                        if (!moved) return;
                        moveEvent.preventDefault();
                        const deltaFrames = Math.round(
                            (moveEvent.clientX - startX) / rect.width * totalFrames
                        );
                        if (isResizing) {
                            targetDurationFrames = Math.max(
                                1,
                                Math.min(maxDurationFrames, startDurationFrames + deltaFrames)
                            );
                            clip.style.width =
                                `${(targetDurationFrames / totalFrames) * 100}%`;
                        } else {
                            targetFrame = Math.max(0, startFrame + deltaFrames);
                            clip.style.left = `${(targetFrame / totalFrames) * 100}%`;
                        }
                    };
                    const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                        window.removeEventListener('pointercancel', onCancel);
                        clip.classList.remove('astronaut-animation-clip-resizing');
                        if (moved) {
                            if (isResizing) {
                                resizeAstronautAnimationClip(instance, targetDurationFrames);
                            } else {
                                moveAstronautAnimationClip(instance, targetFrame);
                            }
                        } else {
                            seekTimeline(startFrame / FRAME_RATE);
                            setAstronautAnimationStatus(
                                `"${animation.name}" dipilih, frame ${startFrame}–${startFrame + durationFrames}.`
                            );
                        }
                    };
                    const onCancel = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                        window.removeEventListener('pointercancel', onCancel);
                        clip.classList.remove('astronaut-animation-clip-resizing');
                        renderAstronautAnimationClips();
                    };
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                    window.addEventListener('pointercancel', onCancel);
                });
                lane.appendChild(clip);
            });
            astronautAnimationUi.remove.disabled =
                !selectedAstronautAnimationInstanceId ||
                !astronautAnimationInstances.some(
                    clip => clip.id === selectedAstronautAnimationInstanceId
                );
            updateAstronautAnimationClipboardButtons();
            scheduleTimelineSnapshotPublish();
        }

        async function resizeAstronautAnimationClip(instance, targetDurationFrames) {
            const animation = astronautAnimationLibraryById.get(instance.animationId);
            if (!animation || !Number.isSafeInteger(targetDurationFrames) ||
                targetDurationFrames < 1 || targetDurationFrames > animation.frameSpan) {
                renderAstronautAnimationClips();
                setAstronautAnimationStatus('Durasi klip tidak valid.', true);
                return;
            }
            const targetEndFrame = instance.startFrame + targetDurationFrames;
            const overlaps = astronautAnimationInstances.some(other => {
                if (other.id === instance.id) return false;
                const otherAnimation = astronautAnimationLibraryById.get(other.animationId);
                return otherAnimation &&
                    instance.startFrame <
                        other.startFrame +
                            getAstronautAnimationClipDurationFrames(other, otherAnimation) &&
                    other.startFrame < targetEndFrame;
            });
            if (overlaps) {
                renderAstronautAnimationClips();
                setAstronautAnimationStatus(
                    'Durasi klip tidak dapat melewati klip Astronaut berikutnya.',
                    true
                );
                return;
            }

            const previousDurationFrames =
                getAstronautAnimationClipDurationFrames(instance, animation);
            if (targetDurationFrames === previousDurationFrames) {
                populateKeyframes();
                return;
            }
            instance.durationFrames = targetDurationFrames;
            updateTimelineScale();
            try {
                await persistAstronautAnimationInstances();
                setAstronautAnimationStatus(
                    `Durasi "${animation.name}" diubah menjadi ${targetDurationFrames} dari ${animation.frameSpan} frame.`
                );
            } catch (error) {
                instance.durationFrames = previousDurationFrames;
                updateTimelineScale();
                setAstronautAnimationStatus(`Durasi klip gagal disimpan: ${error.message}`, true);
            }
        }

        async function moveAstronautAnimationClip(instance, targetFrame) {
            const animation = astronautAnimationLibraryById.get(instance.animationId);
            if (!animation || !Number.isSafeInteger(targetFrame)) {
                renderAstronautAnimationClips();
                setAstronautAnimationStatus('Posisi klip tidak valid.', true);
                return;
            }
            if (targetFrame === instance.startFrame) {
                populateKeyframes();
                return;
            }
            const durationFrames = getAstronautAnimationClipDurationFrames(
                instance,
                animation
            );
            const endFrame = targetFrame + durationFrames;
            const overlaps = astronautAnimationInstances.some(other => {
                if (other.id === instance.id) return false;
                const otherAnimation = astronautAnimationLibraryById.get(other.animationId);
                return otherAnimation &&
                    targetFrame < other.startFrame +
                        getAstronautAnimationClipDurationFrames(other, otherAnimation) &&
                    other.startFrame < endFrame;
            });
            if (overlaps) {
                renderAstronautAnimationClips();
                setAstronautAnimationStatus(
                    'Klip tidak dapat dipindah karena bertumpuk dengan klip Astronaut lain.',
                    true
                );
                return;
            }

            const previousStartFrame = instance.startFrame;
            instance.startFrame = targetFrame;
            selectedAstronautAnimationInstanceId = instance.id;
            updateTimelineScale();
            try {
                await persistAstronautAnimationInstances();
                setAstronautAnimationStatus(
                    `Klip "${animation.name}" dipindah ke frame ${targetFrame}–${endFrame}.`
                );
            } catch (error) {
                instance.startFrame = previousStartFrame;
                updateTimelineScale();
                setAstronautAnimationStatus(`Klip gagal dipindah: ${error.message}`, true);
            }
        }

        async function loadAstronautAnimationData() {
            const [animationResponse, timelineResponse] = await Promise.all([
                fetch('/api/character-animations'),
                fetch('/api/astronaut-animation-timeline')
            ]);
            if (!animationResponse.ok) {
                throw new Error(`Pustaka animasi gagal dimuat (HTTP ${animationResponse.status}).`);
            }
            if (!timelineResponse.ok) {
                throw new Error(`Timeline klip gagal dimuat (HTTP ${timelineResponse.status}).`);
            }
            const animationStore = await animationResponse.json();
            const timelineStore = await timelineResponse.json();
            if (!animationStore || animationStore.version !== 1 ||
                !Array.isArray(animationStore.animations) ||
                !timelineStore || timelineStore.version !== 1 ||
                !Array.isArray(timelineStore.clips)) {
                throw new Error('Format pustaka animasi atau timeline tidak valid.');
            }
            astronautAnimationLibrary = animationStore.animations.map(prepareAstronautAnimation);
            astronautAnimationLibraryById = new Map(
                astronautAnimationLibrary.map(animation => [animation.id, animation])
            );
            const instances = timelineStore.clips.map(clip => {
                if (!astronautAnimationLibraryById.has(clip.animationId)) {
                    throw new Error(`Animasi ${clip.animationId} pada timeline tidak ditemukan.`);
                }
                const animation = astronautAnimationLibraryById.get(clip.animationId);
                const durationFrames = clip.durationFrames ?? animation.frameSpan;
                if (!Number.isSafeInteger(clip.startFrame) || clip.startFrame < 0 ||
                    !Number.isSafeInteger(durationFrames) || durationFrames < 1 ||
                    durationFrames > animation.frameSpan ||
                    !Number.isSafeInteger(clip.startFrame + durationFrames)) {
                    throw new Error(`Frame klip "${animation.name}" tidak valid.`);
                }
                return { ...clip, durationFrames };
            }).sort((first, second) => first.startFrame - second.startFrame);
            for (let index = 1; index < instances.length; index++) {
                const previous = instances[index - 1];
                if (instances[index].startFrame <
                    previous.startFrame + previous.durationFrames) {
                    throw new Error('Terdapat klip Astronaut yang saling bertumpuk pada timeline.');
                }
            }
            astronautAnimationInstances = instances;
            updateTimelineScale();
            populateAstronautAnimationSelect();
            setAstronautAnimationStatus(
                instances.length
                    ? `${instances.length} klip animasi Astronaut dimuat.`
                    : 'Pilih Animasi JSON untuk menambahkan klip.'
            );
            return astronautAnimationLibrary;
        }

        function ensureAstronautAnimationData() {
            if (!astronautAnimationLibraryPromise) {
                astronautAnimationLibraryPromise = loadAstronautAnimationData()
                    .catch(error => {
                        astronautAnimationLibraryPromise = null;
                        setAstronautAnimationStatus(error.message, true);
                        throw error;
                    });
            }
            return astronautAnimationLibraryPromise;
        }

        function populateAstronautAnimationSelect() {
            astronautAnimationUi.select.replaceChildren();
            astronautAnimationLibrary.forEach(animation => {
                const option = document.createElement('option');
                option.value = animation.id;
                option.textContent = `${animation.name} (${animation.frameSpan} frame)`;
                astronautAnimationUi.select.appendChild(option);
            });
            if (!astronautAnimationLibrary.length) {
                const option = document.createElement('option');
                option.value = '';
                option.textContent = 'Belum ada animasi JSON tersimpan';
                astronautAnimationUi.select.appendChild(option);
            }
            astronautAnimationUi.select.disabled = !astronautAnimationLibrary.length;
            astronautAnimationUi.apply.disabled = !astronautAnimationLibrary.length;
        }

        async function persistAstronautAnimationInstances() {
            const response = await fetch('/api/astronaut-animation-timeline', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    version: 1,
                    clips: astronautAnimationInstances.map(
                        ({ id, animationId, startFrame, durationFrames }) => ({
                            id,
                            animationId,
                            startFrame,
                            durationFrames
                        })
                    )
                })
            });
            const responseText = await response.text();
            let result;
            try {
                result = responseText ? JSON.parse(responseText) : {};
            } catch (error) {
                throw new Error(`Respons server bukan JSON: ${error.message}`);
            }
            if (!response.ok) {
                throw new Error(result.error || `HTTP ${response.status}`);
            }
        }

        function closeAstronautAnimationPicker() {
            astronautAnimationUi.picker.classList.add('hidden');
            if (astronautAnimationPickerShouldResumePlayback && !isSequencePlaying) {
                setSequencePlaying(true);
            }
            astronautAnimationPickerShouldResumePlayback = false;
        }

        async function openAstronautAnimationPicker() {
            astronautAnimationPickerStartFrame = Math.round(
                timelinePosition * FRAME_RATE
            );
            astronautAnimationPickerShouldResumePlayback = isSequencePlaying;
            if (astronautAnimationPickerShouldResumePlayback) setSequencePlaying(false);
            astronautAnimationUi.insertFrame.textContent =
                `Klip akan dimulai pada frame ${astronautAnimationPickerStartFrame}.`;
            astronautAnimationUi.picker.classList.remove('hidden');
            setAstronautAnimationPickerStatus('Memuat pustaka animasi...');
            try {
                await ensureAstronautAnimationData();
                await loadAstronautAnimationData();
                populateAstronautAnimationSelect();
                setAstronautAnimationPickerStatus(
                    astronautAnimationLibrary.length
                        ? 'Pilih klip. Durasi asli animasi akan dipertahankan.'
                        : 'Belum ada file animasi di folder animations/.',
                    !astronautAnimationLibrary.length
                );
            } catch (error) {
                setAstronautAnimationPickerStatus(error.message, true);
            }
        }

        async function applySelectedAstronautAnimation() {
            const animation = astronautAnimationLibraryById.get(
                astronautAnimationUi.select.value
            );
            if (!animation) {
                setAstronautAnimationPickerStatus('Pilih animasi JSON yang tersedia.', true);
                return;
            }
            const startFrame = astronautAnimationPickerStartFrame;
            const durationFrames = animation.frameSpan;
            const endFrame = startFrame + durationFrames;
            if (!Number.isSafeInteger(endFrame)) {
                setAstronautAnimationPickerStatus(
                    'Rentang klip terlalu besar untuk diproses.',
                    true
                );
                return;
            }
            const overlaps = astronautAnimationInstances.some(instance => {
                const existing = astronautAnimationLibraryById.get(instance.animationId);
                return existing &&
                    startFrame < instance.startFrame +
                        getAstronautAnimationClipDurationFrames(instance, existing) &&
                    instance.startFrame < endFrame;
            });
            if (overlaps) {
                setAstronautAnimationPickerStatus(
                    'Klip bertumpuk dengan klip Astronaut lain. Pilih frame kosong.',
                    true
                );
                return;
            }

            const instance = {
                id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
                animationId: animation.id,
                startFrame,
                durationFrames
            };
            astronautAnimationInstances.push(instance);
            selectedAstronautAnimationInstanceId = instance.id;
            updateTimelineScale();
            astronautAnimationUi.apply.disabled = true;
            setAstronautAnimationPickerStatus('Menyimpan penempatan klip...');
            try {
                await persistAstronautAnimationInstances();
                closeAstronautAnimationPicker();
                setAstronautAnimationStatus(
                    `"${animation.name}" diterapkan pada frame ${startFrame}–${endFrame}.`
                );
            } catch (error) {
                astronautAnimationInstances = astronautAnimationInstances.filter(
                    clip => clip.id !== instance.id
                );
                selectedAstronautAnimationInstanceId = null;
                updateTimelineScale();
                setAstronautAnimationPickerStatus(error.message, true);
            } finally {
                astronautAnimationUi.apply.disabled = !astronautAnimationLibrary.length;
            }
        }

        async function removeSelectedAstronautAnimation() {
            const selectedIndex = astronautAnimationInstances.findIndex(
                clip => clip.id === selectedAstronautAnimationInstanceId
            );
            if (selectedIndex < 0) return;
            const previousInstances = astronautAnimationInstances;
            const [removed] = previousInstances.splice(selectedIndex, 1);
            selectedAstronautAnimationInstanceId = null;
            updateTimelineScale();
            try {
                await persistAstronautAnimationInstances();
                setAstronautAnimationStatus('Klip Astronaut dihapus dari timeline.');
            } catch (error) {
                previousInstances.splice(selectedIndex, 0, removed);
                astronautAnimationInstances = previousInstances;
                selectedAstronautAnimationInstanceId = removed.id;
                updateTimelineScale();
                setAstronautAnimationStatus(`Klip gagal dihapus: ${error.message}`, true);
            }
        }

        function copySelectedAstronautAnimationClip() {
            const instance = astronautAnimationInstances.find(
                clip => clip.id === selectedAstronautAnimationInstanceId
            );
            const animation = instance &&
                astronautAnimationLibraryById.get(instance.animationId);
            if (!instance || !animation) {
                setAstronautAnimationStatus('Pilih bar animasi Astronaut untuk menyalinnya.', true);
                return;
            }
            copiedAstronautAnimationClip = {
                animationId: instance.animationId,
                durationFrames: getAstronautAnimationClipDurationFrames(instance, animation)
            };
            copiedNarrationItems = [];
            updateAstronautAnimationClipboardButtons();
            setAstronautAnimationStatus(
                `Klip "${animation.name}" disalin. Tempel dengan Ctrl+V pada timeline.`
            );
        }

        async function pasteAstronautAnimationClip() {
            if (!copiedAstronautAnimationClip || isPastingAstronautAnimationClip) return;
            const animation = astronautAnimationLibraryById.get(
                copiedAstronautAnimationClip.animationId
            );
            if (!animation) {
                setAstronautAnimationStatus('Animasi sumber klip salinan tidak ditemukan.', true);
                return;
            }

            const playheadFrame = Math.round(timelinePosition * FRAME_RATE);
            const playheadClip = astronautAnimationInstances.find(instance => {
                const instanceAnimation = astronautAnimationLibraryById.get(
                    instance.animationId
                );
                return instanceAnimation &&
                    playheadFrame >= instance.startFrame &&
                    playheadFrame < instance.startFrame +
                        getAstronautAnimationClipDurationFrames(instance, instanceAnimation);
            });
            const startFrame = playheadClip
                ? playheadClip.startFrame +
                    getAstronautAnimationClipDurationFrames(
                        playheadClip,
                        astronautAnimationLibraryById.get(playheadClip.animationId)
                    )
                : playheadFrame;
            const durationFrames = copiedAstronautAnimationClip.durationFrames;
            const endFrame = startFrame + durationFrames;
            if (!Number.isSafeInteger(endFrame)) {
                setAstronautAnimationStatus('Rentang klip salinan terlalu besar.', true);
                return;
            }

            const overlaps = astronautAnimationInstances.some(instance => {
                const instanceAnimation = astronautAnimationLibraryById.get(instance.animationId);
                return instanceAnimation &&
                    startFrame < instance.startFrame +
                        getAstronautAnimationClipDurationFrames(instance, instanceAnimation) &&
                    instance.startFrame < endFrame;
            });
            if (overlaps) {
                setAstronautAnimationStatus(
                    `Tidak dapat menempel pada frame ${startFrame}: ruangnya bertabrakan dengan klip lain.`,
                    true
                );
                return;
            }

            const instance = {
                id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
                animationId: copiedAstronautAnimationClip.animationId,
                startFrame,
                durationFrames
            };
            astronautAnimationInstances.push(instance);
            selectedAstronautAnimationInstanceId = instance.id;
            isPastingAstronautAnimationClip = true;
            updateAstronautAnimationClipboardButtons();
            updateTimelineScale();
            try {
                await persistAstronautAnimationInstances();
                setAstronautAnimationStatus(
                    `Klip ditempel pada frame ${startFrame}–${endFrame}.`
                );
            } catch (error) {
                astronautAnimationInstances = astronautAnimationInstances.filter(
                    clip => clip.id !== instance.id
                );
                selectedAstronautAnimationInstanceId = null;
                updateTimelineScale();
                setAstronautAnimationStatus(`Klip gagal ditempel: ${error.message}`, true);
            } finally {
                isPastingAstronautAnimationClip = false;
                updateAstronautAnimationClipboardButtons();
            }
        }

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
        window.addEventListener('resize', updateTimelineScale);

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
            Rocket: {
                object: rocketObj.group, rotationObject: rocketObj.group, theatreObject: rocketTheatre,
                limits: { x: 15, y: 15, z: 15 },
                rotationLimits: { x: Math.PI * 2, y: Math.PI * 2, z: Math.PI * 2 },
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
            const totalFrames = getTimelineExtentFrames();
            const clamped = Math.max(0, Math.min(totalFrames / FRAME_RATE, time));
            const pct = (clamped * FRAME_RATE / totalFrames);

            const layout = geometry || measureTimelineGeometry();
            if (layout && rulerContainer && tracksWrapper) {
                const playheadX = layout.laneOffsetLeft + (pct * layout.laneWidth);
                playheadLine.style.left = `${playheadX}px`;
            }

            const frame = Math.round(clamped * FRAME_RATE);
            const secStr = clamped < 10 ? `0${clamped.toFixed(2)}` : clamped.toFixed(2);
            timeDisplay.textContent = `${secStr}s / ${(totalFrames / FRAME_RATE).toFixed(2)}s`;
            if (frameDisplay) {
                frameDisplay.textContent = `FR ${frame} / ${totalFrames}`;
            }
            btnEnd.title = `Ke akhir range (frame ${timelineRangeEndFrame})`;
            updateCameraPresetFromTime(clamped);
            scheduleTimelineSnapshotPublish();
        }

        // 5. Seek / Scrubbing
        let isScrubbing = false;

        function seekTimeline(time) {
            const clamped = Math.max(
                0,
                Math.min(getTimelineExtentFrames() / FRAME_RATE, time)
            );
            timelinePosition = clamped;
            const theatreTime = Math.min(SEQUENCE_DURATION, clamped);
            if (Math.abs(theatreSheet.sequence.position - theatreTime) > 0.0001) {
                theatreSheet.sequence.position = theatreTime;
            }
            applyAstronautAnimationAtTime(clamped);
            updatePlayheadUI(clamped);
        }

        function applyPendingScrub() {
            if (pendingScrubTime === null) return;
            seekTimeline(pendingScrubTime);
            pendingScrubTime = null;
        }

        function setSequencePlaying(playing) {
            if (playing === isSequencePlaying) return;

            if (playing) {
                const rangeStart = timelineRangeStartFrame / FRAME_RATE;
                const rangeEnd = timelineRangeEndFrame / FRAME_RATE;
                if (timelinePosition < rangeStart || timelinePosition >= rangeEnd) {
                    seekTimeline(rangeStart);
                }
                previousPlaybackTimestamp = performance.now();
                controls.enabled = false;
                transformControls.enabled = false;
                transformControlsHelper.visible = false;
                playIcon.textContent = '⏸';
                playText.textContent = 'Pause';
                togglePlayBtn.classList.remove('bg-white/10', 'text-indigo-200', 'border-white/20');
                togglePlayBtn.classList.add('bg-[#10b981]/20', 'text-[#6ee7b7]', 'border-[#10b981]/40');
            } else {
                theatreSheet.sequence.pause();
                previousPlaybackTimestamp = null;
                stopNarrationAudio();
                controls.enabled = true;
                transformControls.enabled = true;
                transformControlsHelper.visible = selectedObjectName !== null;
                playIcon.textContent = '▶';
                playText.textContent = 'Play';
                togglePlayBtn.classList.remove('bg-[#10b981]/20', 'text-[#6ee7b7]', 'border-[#10b981]/40');
                togglePlayBtn.classList.add('bg-white/10', 'text-indigo-200', 'border-white/20');
            }
            isSequencePlaying = playing;
            scheduleTimelineSnapshotPublish();
        }

        theatreSheet.sequence.pause();
        setSequencePlaying(false);

        function normalizePlaybackPosition() {
            const rangeStart = timelineRangeStartFrame / FRAME_RATE;
            const rangeEnd = timelineRangeEndFrame / FRAME_RATE;
            if (timelinePosition < rangeStart || timelinePosition >= rangeEnd) {
                seekTimeline(rangeStart);
            }
        }

        timelineRangeStartInput.addEventListener('change', () => {
            const frame = Number(timelineRangeStartInput.value);
            if (!Number.isSafeInteger(frame) || frame < 0 ||
                frame >= timelineRangeEndFrame) {
                timelineRangeStartInput.setCustomValidity(
                    'Frame IN harus berupa bilangan non-negatif dan lebih kecil dari OUT.'
                );
                timelineRangeStartInput.reportValidity();
                timelineRangeStartInput.value = String(timelineRangeStartFrame);
                timelineRangeStartInput.setCustomValidity('');
                return;
            }
            timelineRangeStartFrame = frame;
            updatePlaybackRangeInputs();
            normalizePlaybackPosition();
            updateTimelineScale();
        });

        timelineRangeEndInput.addEventListener('change', () => {
            const frame = Number(timelineRangeEndInput.value);
            if (!Number.isSafeInteger(frame) || frame <= timelineRangeStartFrame) {
                timelineRangeEndInput.setCustomValidity(
                    'Frame OUT harus berupa bilangan bulat yang lebih besar dari IN.'
                );
                timelineRangeEndInput.reportValidity();
                timelineRangeEndInput.value = String(timelineRangeEndFrame);
                timelineRangeEndInput.setCustomValidity('');
                return;
            }
            timelineRangeEndFrame = frame;
            timelineRangeEndFollowsContent = false;
            updatePlaybackRangeInputs();
            normalizePlaybackPosition();
            updateTimelineScale();
        });

        timelineRangeEndAutoButton.addEventListener('click', () => {
            timelineRangeEndFollowsContent = true;
            timelineRangeEndFrame = getLastTimelineContentFrame();
            timelineRangeStartFrame = Math.min(
                timelineRangeStartFrame,
                timelineRangeEndFrame - 1
            );
            updatePlaybackRangeInputs();
            normalizePlaybackPosition();
            updateTimelineScale();
        });

        timelineLoopInput.addEventListener('change', () => {
            timelineLoopEnabled = timelineLoopInput.checked;
        });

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
            if (isSequencePlaying || !selectedObjectName ||
                selectableObjects[selectedObjectName].object === camera) {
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

            clearNarrationSelection();
            selectedObjectName = objectName;
            scheduleTimelineSnapshotPublish();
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
            transformControlsHelper.visible = !isSequencePlaying;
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
            scheduleTheatreStatePersistence();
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
            scheduleTheatreStatePersistence();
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
            pendingScrubTime =
                (relX / geometry.laneWidth) * getTimelineExtentFrames() / FRAME_RATE;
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
                if (e.target.classList.contains('keyframe-diamond') ||
                    e.target.closest('.astronaut-animation-clip')) return;
                addScrubListeners(e);
            });
        });

        // 6. Tombol-tombol navigasi playhead
        btnRewind.addEventListener(
            'click',
            () => seekTimeline(timelineRangeStartFrame / FRAME_RATE)
        );
        btnEnd.addEventListener(
            'click',
            () => seekTimeline(timelineRangeEndFrame / FRAME_RATE)
        );

        btnPrevKf.addEventListener('click', () => {
            const cur = timelinePosition;
            const prev = allKeyframeTimes.slice().reverse().find(t => t < cur - 0.05);
            seekTimeline(prev !== undefined ? prev : timelineRangeStartFrame / FRAME_RATE);
        });

        btnNextKf.addEventListener('click', () => {
            const cur = timelinePosition;
            const next = allKeyframeTimes.find(t => t > cur + 0.05);
            seekTimeline(next !== undefined ? next : timelineRangeEndFrame / FRAME_RATE);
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
            const presetTime = Math.min(SEQUENCE_DURATION, time);
            let selectedPreset = cameraPresets[0];
            let shortestDistance = Infinity;

            cameraPresets.forEach(preset => {
                const distance = preset.id === 'overview'
                    ? Math.min(presetTime, SEQUENCE_DURATION - presetTime)
                    : Math.abs(presetTime - preset.time);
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

        toggleTheatreStudioBtn.addEventListener('click', async () => {
            if (studio.ui.isHidden) {
                wasSequencePlayingBeforeStudio = isSequencePlaying;
                timelinePositionBeforeStudio = timelinePosition;
                setSequencePlaying(false);
                seekTimeline(timelinePosition);
                document.getElementById('studio-timeline').classList.add('hidden');
                studio.ui.restore();
                theatreSheet.sequence.pause();
                seekTimeline(timelinePosition);
                toggleTheatreStudioBtn.textContent = 'Back to Preview Timeline';
                toggleTheatreStudioBtn.title = 'Close keyframe editor and return to preview timeline';
            } else {
                const studioPosition = theatreSheet.sequence.position;
                studio.ui.hide();
                timelinePosition = timelinePositionBeforeStudio > SEQUENCE_DURATION &&
                    studioPosition >= SEQUENCE_DURATION
                    ? timelinePositionBeforeStudio
                    : studioPosition;
                timelinePositionBeforeStudio = null;
                theatreSheet.sequence.pause();
                document.getElementById('studio-timeline').classList.remove('hidden');
                requestAnimationFrame(measureTimelineGeometry);
                toggleTheatreStudioBtn.textContent = 'Edit Keyframes';
                toggleTheatreStudioBtn.title = 'Open Theatre.js keyframe editor';
                if (theatreStateSaveTimer !== null) {
                    clearTimeout(theatreStateSaveTimer);
                    theatreStateSaveTimer = null;
                }
                try {
                    await persistTheatreState();
                } catch (error) {
                    setAstronautAnimationStatus(
                        `State Theatre gagal disimpan: ${error.message}`,
                        true
                    );
                }
                refreshKeyframeMap();
                updateTimelineScale();
                seekTimeline(timelinePosition);
                if (wasSequencePlayingBeforeStudio) setSequencePlaying(true);
                else theatreSheet.sequence.pause();
                wasSequencePlayingBeforeStudio = false;
            }
        });

        window.addEventListener('keydown', (event) => {
            const target = event.composedPath ? event.composedPath()[0] : event.target;
            const isTextEntry = target instanceof HTMLElement &&
                (target.isContentEditable || target.matches('input, textarea, select'));
            if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
                !isTextEntry) {
                const shortcut = event.key.toLowerCase();
                if (shortcut === 'c' && selectedNarrationItemIds.size) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    copySelectedNarrationItems();
                    return;
                }
                if (shortcut === 'c' && selectedAstronautAnimationInstanceId &&
                    !selectedTimelineKeyframe) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    copySelectedAstronautAnimationClip();
                    return;
                }
                if (event.key === 'Delete' && selectedNarrationItemIds.size) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    void removeSelectedNarrationItems().catch(reportNarrationError);
                    return;
                }
                if (shortcut === 'v' && copiedNarrationItems.length) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    void pasteNarrationItems().catch(reportNarrationError);
                    return;
                }
                if (shortcut === 'v' && copiedAstronautAnimationClip) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    void pasteAstronautAnimationClip();
                    return;
                }
            }
            if (event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.altKey) {
                if (!isTextEntry && selectedNarrationItemIds.size) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    void removeSelectedNarrationItems().catch(reportNarrationError);
                    return;
                }
                if (!isTextEntry && (selectedTimelineKeyframe ||
                    selectedAstronautAnimationInstanceId)) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    if (selectedTimelineKeyframe) removeSelectedTimelineKeyframe();
                    else removeSelectedAstronautAnimation();
                    return;
                }
            }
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
        astronautAnimationUi.add.addEventListener('click', openAstronautAnimationPicker);
        narrationTimelineUi.close.addEventListener('click', () => {
            narrationTimelineUi.picker.close();
        });
        narrationTimelineUi.picker.addEventListener('click', event => {
            if (event.target === narrationTimelineUi.picker) {
                narrationTimelineUi.picker.close();
            }
        });
        astronautAnimationUi.copy.addEventListener(
            'click',
            copySelectedAstronautAnimationClip
        );
        astronautAnimationUi.paste.addEventListener(
            'click',
            pasteAstronautAnimationClip
        );
        astronautAnimationUi.close.addEventListener('click', closeAstronautAnimationPicker);
        astronautAnimationUi.cancel.addEventListener('click', closeAstronautAnimationPicker);
        astronautAnimationUi.picker.addEventListener('click', event => {
            if (event.target === astronautAnimationUi.picker) {
                closeAstronautAnimationPicker();
            }
        });
        astronautAnimationUi.apply.addEventListener(
            'click',
            applySelectedAstronautAnimation
        );
        astronautAnimationUi.remove.addEventListener(
            'click',
            removeSelectedAstronautAnimation
        );
        async function sendTimelineCommandResult(clientId, requestId, result) {
            try {
                const response = await fetch('/api/timeline-sync', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        kind: 'result',
                        clientId,
                        payload: { requestId, ...result }
                    })
                });
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }
            } catch (error) {
                console.error('Gagal mengirim hasil perintah remote timeline:', error);
            }
        }

        async function applyRemoteTimelineCommand(message) {
            const command = message.command;
            const clientId = message.clientId;
            try {
                switch (command.type) {
                    case 'seek':
                        if (!Number.isSafeInteger(command.frame)) {
                            throw new Error('Frame tujuan tidak valid.');
                        }
                        seekTimeline(command.frame / FRAME_RATE);
                        break;
                    case 'set-playing':
                        if (typeof command.playing !== 'boolean') {
                            throw new Error('Status playback tidak valid.');
                        }
                        setSequencePlaying(command.playing);
                        break;
                    case 'select-keyframe': {
                        const marker = [...document.querySelectorAll('.keyframe-diamond')]
                            .find(candidate => candidate.dataset.object === command.objectName &&
                                Math.abs(Number(candidate.dataset.time) - command.sourceTime) < 0.0001);
                        if (!marker) throw new Error('Keyframe yang dipilih tidak lagi tersedia.');
                        selectTimelineKeyframe(
                            command.objectName,
                            command.sourceTime,
                            marker
                        );
                        seekTimeline(command.sourceTime);
                        break;
                    }
                    case 'move-keyframe':
                        if (!Number.isSafeInteger(command.targetFrame)) {
                            throw new Error('Frame tujuan keyframe tidak valid.');
                        }
                        await moveTimelineKeyframe(
                            command.objectName,
                            command.sourceTime,
                            command.targetFrame / FRAME_RATE
                        );
                        break;
                    case 'delete-keyframe':
                        selectedTimelineKeyframe = {
                            objectName: command.objectName,
                            time: command.sourceTime
                        };
                        await removeSelectedTimelineKeyframe();
                        break;
                    case 'select-object':
                        selectTimelineObject(command.objectName);
                        break;
                    case 'select-clip': {
                        const clip = astronautAnimationInstances.find(
                            instance => instance.id === command.clipId
                        );
                        if (!clip) throw new Error('Klip yang dipilih tidak lagi tersedia.');
                        selectedTimelineKeyframe = null;
                        selectedAstronautAnimationInstanceId = clip.id;
                        clearNarrationSelection();
                        renderAstronautAnimationClips();
                        seekTimeline(clip.startFrame / FRAME_RATE);
                        break;
                    }
                    case 'move-clip': {
                        const clip = astronautAnimationInstances.find(
                            instance => instance.id === command.clipId
                        );
                        if (!clip) throw new Error('Klip yang dipindah tidak lagi tersedia.');
                        await moveAstronautAnimationClip(clip, command.targetFrame);
                        break;
                    }
                    case 'delete-clip':
                        selectedAstronautAnimationInstanceId = command.clipId;
                        await removeSelectedAstronautAnimation();
                        break;
                    case 'select-narration':
                        selectNarrationItem(command.itemId, command.additive);
                        break;
                    case 'move-narrations':
                        await applyRemoteNarrationMove(command.items);
                        break;
                    case 'delete-narrations':
                        clearNarrationSelection();
                        command.items.forEach(item => selectedNarrationItemIds.add(item.id));
                        await removeSelectedNarrationItems();
                        break;
                    case 'duplicate-narrations':
                        await duplicateNarrationPlacements(command.items);
                        break;
                    case 'open-narration-picker':
                        await openNarrationPicker();
                        break;
                    case 'request-narration-library':
                        await loadNarrationLibrary();
                        break;
                    case 'add-narration-title': {
                        const projects = await loadNarrationLibrary();
                        const project = projects.find(item => item.title === command.title);
                        if (!project) throw new Error('Judul narasi tidak ditemukan.');
                        await insertNarrationProject(project, command.startFrame);
                        break;
                    }
                    case 'refresh-narration-timeline':
                        await refreshNarrationTimeline();
                        break;
                    case 'add-clip':
                        await ensureAstronautAnimationData();
                        astronautAnimationPickerStartFrame = command.startFrame;
                        populateAstronautAnimationSelect();
                        astronautAnimationUi.select.value = command.animationId;
                        await applySelectedAstronautAnimation();
                        break;
                    case 'set-range-start':
                        if (!Number.isSafeInteger(command.frame) ||
                            command.frame < 0 || command.frame >= timelineRangeEndFrame) {
                            throw new Error('Frame IN harus valid dan lebih kecil dari OUT.');
                        }
                        timelineRangeStartFrame = command.frame;
                        updatePlaybackRangeInputs();
                        normalizePlaybackPosition();
                        updateTimelineScale();
                        break;
                    case 'set-range-end':
                        if (!Number.isSafeInteger(command.frame) ||
                            command.frame <= timelineRangeStartFrame) {
                            throw new Error('Frame OUT harus lebih besar dari IN.');
                        }
                        timelineRangeEndFrame = command.frame;
                        timelineRangeEndFollowsContent = false;
                        updatePlaybackRangeInputs();
                        normalizePlaybackPosition();
                        updateTimelineScale();
                        break;
                    case 'set-loop':
                        timelineLoopInput.checked = Boolean(command.enabled);
                        timelineLoopInput.dispatchEvent(new Event('change'));
                        scheduleTimelineSnapshotPublish();
                        break;
                    case 'auto-range':
                        timelineRangeEndAutoButton.click();
                        break;
                    case 'previous-keyframe':
                        btnPrevKf.click();
                        break;
                    case 'next-keyframe':
                        btnNextKf.click();
                        break;
                    case 'rewind':
                        btnRewind.click();
                        break;
                    case 'end':
                        btnEnd.click();
                        break;
                    default:
                        throw new Error(`Perintah tidak didukung: ${command.type}`);
                }
                scheduleTimelineSnapshotPublish();
                await sendTimelineCommandResult(clientId, command.requestId, {
                    ok: true,
                    message: 'Perubahan diterapkan.'
                });
            } catch (error) {
                console.error('Perintah remote timeline gagal:', error);
                await sendTimelineCommandResult(clientId, command.requestId, {
                    ok: false,
                    error: error.message
                });
            }
        }

        const timelineEventSource = new EventSource('/api/timeline-events?role=editor');
        timelineEventSource.addEventListener('open', () => {
            scheduleTimelineSnapshotPublish();
        });
        timelineEventSource.addEventListener('timeline-presence', event => {
            const presence = JSON.parse(event.data);
            const shouldHideTimeline = presence.activeCount > 0;
            const wasHidden = timelineFooter.classList.contains('hidden');
            timelineFooter.classList.toggle('hidden', shouldHideTimeline);
            if (wasHidden && !shouldHideTimeline) {
                updateTimelineScale();
                requestAnimationFrame(measureTimelineGeometry);
            }
        });
        timelineEventSource.addEventListener('timeline-command', event => {
            void applyRemoteTimelineCommand(JSON.parse(event.data));
        });
        timelineEventSource.addEventListener('error', () => {
            if (!timelineEventSource || timelineEventSource.readyState === EventSource.CLOSED) {
                console.error('Koneksi sinkronisasi timeline terputus.');
            }
        });

        detachedTimelineButton.addEventListener('click', async () => {
            const timelineWindow = window.open('about:blank', '_blank');
            if (timelineWindow) timelineWindow.opener = null;
            detachedTimelineButton.disabled = true;
            timelineShareStatus.textContent = 'Menyiapkan URL timeline...';
            try {
                const response = await fetch('/api/timeline-access');
                if (!response.ok) {
                    const result = await response.json();
                    throw new Error(result.error || `HTTP ${response.status}`);
                }
                const access = await response.json();
                if (timelineWindow && !timelineWindow.closed) {
                    timelineWindow.location.replace(access.localUrl);
                }
                timelineShareUrl.value =
                    access.networkUrls[0] || access.localUrl;
                timelineShareStatus.textContent = access.networkUrls.length
                    ? 'URL jaringan siap. Tempelkan di browser/perangkat lain pada jaringan yang sama.'
                    : 'Tidak ada alamat jaringan lokal; gunakan URL ini di komputer yang sama.';
                timelineShareDialog.showModal();
            } catch (error) {
                if (timelineWindow && !timelineWindow.closed) timelineWindow.close();
                timelineShareStatus.textContent =
                    `Gagal menyiapkan timeline terpisah: ${error.message}`;
                console.error('Gagal membuka timeline terpisah:', error);
                timelineShareDialog.showModal();
            } finally {
                detachedTimelineButton.disabled = false;
            }
        });
        document.getElementById('btn-copy-timeline-url').addEventListener('click', async () => {
            timelineShareUrl.select();
            try {
                await navigator.clipboard.writeText(timelineShareUrl.value);
                timelineShareStatus.textContent = 'URL berhasil disalin.';
            } catch (error) {
                timelineShareStatus.textContent =
                    'Pilih URL lalu salin dengan Ctrl+C (atau Cmd+C).';
            }
        });
        astronautAnimationUi.select.addEventListener('change', () => {
            setAstronautAnimationPickerStatus('');
        });
        window.addEventListener('keydown', event => {
            if (event.key === 'Escape' &&
                !astronautAnimationUi.picker.classList.contains('hidden')) {
                closeAstronautAnimationPicker();
            }
        });
        ensureAstronautAnimationData().catch(error => {
            console.error('Animasi Astronaut gagal dimuat:', error);
        });

        /**
         * ============================================================================
         * 10. RESPONSIVE RESIZE HANDLER & MAIN ANIMATION LOOP
         * ============================================================================
         */
        const audioFrameState = {
            listener: {
                position: new THREE.Vector3(),
                forward: new THREE.Vector3(),
                up: new THREE.Vector3()
            },
            sources: {
                rocket: new THREE.Vector3(),
                astronaut: new THREE.Vector3(),
                camera: new THREE.Vector3()
            }
        };

        window.addEventListener('resize', () => {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        });

        function animate() {
            requestAnimationFrame(animate);

            applyPendingScrub();
            if (studio.ui.isHidden) {
                if (isSequencePlaying) {
                    if (previousPlaybackTimestamp === null) {
                        previousPlaybackTimestamp = performance.now();
                    } else {
                        const now = performance.now();
                        const elapsed = Math.max(0, (now - previousPlaybackTimestamp) / 1000);
                        previousPlaybackTimestamp = now;
                        const rangeStart = timelineRangeStartFrame / FRAME_RATE;
                        const rangeEnd = timelineRangeEndFrame / FRAME_RATE;
                        let nextPosition = timelinePosition + elapsed;
                        if (nextPosition >= rangeEnd) {
                            if (timelineLoopEnabled) {
                                const rangeDuration = rangeEnd - rangeStart;
                                nextPosition = rangeStart +
                                    ((nextPosition - rangeStart) % rangeDuration);
                            } else {
                                nextPosition = rangeEnd;
                            }
                        }
                        seekTimeline(nextPosition);
                        if (!timelineLoopEnabled && nextPosition >= rangeEnd) {
                            setSequencePlaying(false);
                        }
                    }
                }
            } else {
                timelinePosition = theatreSheet.sequence.position;
            }
            const currentTime = studio.ui.isHidden
                ? timelinePosition
                : theatreSheet.sequence.position;
            syncNarrationAudioPlayback(
                currentTime,
                studio.ui.isHidden && isSequencePlaying
            );
            const starTime = starClock.getElapsedTime();
            applyAstronautAnimationAtTime(currentTime);
            updateRocketLaunchEffects(currentTime);

            // 1. Sinyal denyut pemancar satelit (beacon pulse ring)
            const pulsePhase = (currentTime * 1.8) % 1;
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
                updatePlayheadUI(currentTime);
            }

            if (selectedObjectName) {
                updateSelectionHighlight();
                updateTransformInputs();
            }

            controls.update();
            if (audioEnabled) {
                camera.getWorldPosition(audioFrameState.listener.position);
                camera.getWorldDirection(audioFrameState.listener.forward);
                audioFrameState.listener.up
                    .set(0, 1, 0)
                    .applyQuaternion(camera.quaternion);
                rocketObj.group.getWorldPosition(audioFrameState.sources.rocket);
                astronautObj.group.getWorldPosition(audioFrameState.sources.astronaut);
                audioFrameState.sources.camera.copy(audioFrameState.listener.position);
                chiptuneSfx.update(
                    currentTime,
                    studio.ui.isHidden && isSequencePlaying,
                    audioFrameState
                );
            }
            renderer.render(scene, camera);
        }

        animate();
