<?php

declare(strict_types=1);

namespace WBoost\Web\Services\SocialNetwork;

use WBoost\Web\Value\EditorTextInput;
use WBoost\Web\Value\PlaceholderFrame;
use WBoost\Web\Value\TextBackground;

/**
 * Single source of truth for the textbox ↔ input binding on a canvas document.
 *
 * Unlike image placeholders — whose Fabric objects carry a reliable `inputId`
 * custom property minted at admin time and looked up directly
 * ({@see CanvasPlaceholderGeometry::placeholderObjectsByInputId()}) — textbox
 * objects cannot be trusted to carry that property: variants saved during the
 * Fabric v7 migration window lost the custom property off their canvas objects
 * while keeping it on inputs[]. So text geometry is bound POSITIONALLY: the
 * i-th VISIBLE Textbox object on the canvas corresponds to inputs[i] —
 * non-textbox objects never appear in inputs[], and neither do DESIGN-hidden
 * textboxes (the editor's per-layer eye toggle → `visible: false` in the
 * canvas document; the editor excludes them from inputs[] on save, so they are
 * not fillable). This is the exact contract the editor uses on save
 * (buildVariantPayload in assets/controllers/canvas_payload.js applies the
 * identical filters), so it is authoritative.
 *
 * Both the renderer (which re-stamps the inputId before applying overrides) and
 * every consumer that needs per-text-input geometry (API listing, web fill
 * overlay) go through here, so the binding can never diverge between the pixels
 * a consumer draws a box at and the text the export actually substitutes.
 */
readonly final class TextInputObjectBinder
{
    public function __construct(
        private CanvasPlaceholderGeometry $geometry,
    ) {
    }

    /**
     * The positional binding as a map of canvas-object index → inputId, for
     * every textbox that has a matching input. Used by the renderer to stamp the
     * authoritative inputId onto each canvas object before override application.
     *
     * @param array<array-key, mixed> $canvas decoded canvas JSON
     * @param array<EditorTextInput> $inputs
     * @return array<int, string>
     */
    public function inputIdByObjectIndex(array $canvas, array $inputs): array
    {
        return self::positionalBinding($canvas, $inputs);
    }

    /**
     * {@see inputIdByObjectIndex()} without an instance — for the pure,
     * static canvas transforms that must stamp the binding before they move
     * textboxes around ({@see \WBoost\Web\Services\Template\RepeatableRows}).
     *
     * @param array<array-key, mixed> $canvas decoded canvas JSON
     * @param array<EditorTextInput> $inputs
     * @return array<int, string>
     */
    public static function positionalBinding(array $canvas, array $inputs): array
    {
        $objects = $canvas['objects'] ?? null;
        if (!is_array($objects)) {
            return [];
        }

        $inputs = array_values($inputs);
        $map = [];
        $textboxIndex = 0;

        foreach ($objects as $index => $object) {
            if (!is_array($object)) {
                continue;
            }

            $type = $object['type'] ?? null;
            if (!is_string($type) || strtolower($type) !== 'textbox') {
                continue;
            }

            // Design-hidden textbox: not in inputs[] (see class docblock) —
            // it must not consume an input slot or every binding after it
            // would shift by one.
            if (($object['visible'] ?? true) === false) {
                continue;
            }

            $input = $inputs[$textboxIndex] ?? null;
            if ($input instanceof EditorTextInput && is_int($index)) {
                $map[$index] = $input->inputId;
            }

            $textboxIndex++;
        }

        return $map;
    }

    /**
     * Stacking order of every placeholder — text AND image — keyed by inputId.
     * The value is the object's index within the canvas `objects` array
     * (Fabric's paint order: 0 = backmost, higher = painted on top), so sorting
     * text and image inputs together by this value yields the design's layer
     * stack. Values may have gaps: decorative (non-placeholder) objects occupy
     * indexes too — only the relative order is meaningful.
     *
     * @param array<array-key, mixed> $canvas decoded canvas JSON
     * @param array<EditorTextInput> $inputs
     * @return array<string, int>
     */
    public function layerIndexesByInputId(array $canvas, array $inputs): array
    {
        $indexes = [];

        foreach ($this->inputIdByObjectIndex($canvas, $inputs) as $index => $inputId) {
            // First textbox wins for a duplicate inputId — the framesByInputId convention.
            $indexes[$inputId] ??= $index;
        }

        foreach ($this->geometry->placeholderObjectIndexesByInputId($canvas) as $inputId => $index) {
            $indexes[$inputId] ??= $index;
        }

        return $indexes;
    }

    /**
     * Text-style metrics of every text placeholder, keyed by inputId — what a
     * Fabric runtime needs to re-measure the wrapped height of a filled text
     * (container reflow): font family/size, line height, char spacing, the
     * text background (its padding / gap / fixed height shape the box). Values
     * are normalized (legacy v5 rows carry numerics as strings); defaults
     * mirror Fabric's own Textbox defaults. Consumed by the fill overlay and
     * the API listing so client-side reflow uses the same numbers everywhere.
     *
     * @param array<array-key, mixed> $canvas decoded canvas JSON
     * @param array<EditorTextInput> $inputs
     * @return array<string, array{fontFamily: string, fontSize: float, lineHeight: float, charSpacing: float, textAlign: string, textBackground: null|array<string, mixed>}>
     */
    public function textStylesByInputId(array $canvas, array $inputs): array
    {
        $objects = $canvas['objects'] ?? null;
        if (!is_array($objects)) {
            return [];
        }

        $styles = [];

        foreach ($this->inputIdByObjectIndex($canvas, $inputs) as $index => $inputId) {
            $object = $objects[$index] ?? null;
            if (!is_array($object) || isset($styles[$inputId])) {
                continue;
            }

            $styles[$inputId] = [
                'fontFamily' => is_string($object['fontFamily'] ?? null) && $object['fontFamily'] !== ''
                    ? $object['fontFamily']
                    : 'Times New Roman',
                'fontSize' => is_numeric($object['fontSize'] ?? null) ? (float) $object['fontSize'] : 40.0,
                'lineHeight' => is_numeric($object['lineHeight'] ?? null) ? (float) $object['lineHeight'] : 1.16,
                'charSpacing' => is_numeric($object['charSpacing'] ?? null) ? (float) $object['charSpacing'] : 0.0,
                'textAlign' => in_array($object['textAlign'] ?? null, ['left', 'center', 'right', 'justify'], true)
                    ? $object['textAlign']
                    : 'left',
                // „Pozadí textu“: the padding / lanes are part of the box, so a
                // client re-measuring the text needs them (canonical shape of
                // fabric_text_background.js, null = none).
                'textBackground' => TextBackground::fromObject($object)?->toCanvas(),
            ];
        }

        return $styles;
    }

    /**
     * Displayed bounding box of every text placeholder, keyed by inputId,
     * derived from the positional binding + each object's displayed bounding
     * box. Mirrors {@see CanvasPlaceholderGeometry::framesByInputId()} for
     * images, in the same canvas pixel coordinate space (v1: axis-aligned).
     *
     * @param array<array-key, mixed> $canvas decoded canvas JSON
     * @param array<EditorTextInput> $inputs
     * @return array<string, PlaceholderFrame>
     */
    public function framesByInputId(array $canvas, array $inputs): array
    {
        $objects = $canvas['objects'] ?? null;
        if (!is_array($objects)) {
            return [];
        }

        $frames = [];

        foreach ($this->inputIdByObjectIndex($canvas, $inputs) as $index => $inputId) {
            $object = $objects[$index] ?? null;
            if (!is_array($object)) {
                continue;
            }

            $frame = $this->geometry->frameFromObject($object);
            // First textbox wins for a given inputId, matching the render
            // template's `liveObjects.find(o => o.inputId === id)` (first match),
            // so the API/overlay box and the export's substituted textbox agree.
            // (Only reachable with duplicate inputIds, i.e. legacy/corrupt data.)
            if ($frame !== null && !isset($frames[$inputId])) {
                $frames[$inputId] = $frame;
            }
        }

        return $frames;
    }
}
