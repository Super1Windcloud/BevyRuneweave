use bevy::{
    light::NotShadowCaster,
    pbr::{DistanceFog, FogFalloff},
    prelude::*,
};
use bevy_mod_scripting::bindings::{FunctionCallContext, InteropError, WorldExtensions};
use serde::Deserialize;

#[derive(Component, Clone, Copy)]
struct MutedSun {
    illuminance: f32,
    shadows: bool,
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
pub(super) fn set_directional_lighting(world: &mut World, enabled: bool) {
    let lights: Vec<_> = world
        .query_filtered::<Entity, With<DirectionalLight>>()
        .iter(world)
        .collect();
    for id in lights {
        let mut entity = world.entity_mut(id);
        if enabled {
            if let Some(sun) = entity.take::<MutedSun>() {
                let mut light = entity.get_mut::<DirectionalLight>().unwrap();
                light.illuminance = sun.illuminance;
                light.shadow_maps_enabled = sun.shadows;
            }
        } else if !entity.contains::<MutedSun>() {
            let mut light = entity.get_mut::<DirectionalLight>().unwrap();
            let sun = MutedSun {
                illuminance: light.illuminance,
                shadows: light.shadow_maps_enabled,
            };
            light.illuminance = 0.0;
            light.shadow_maps_enabled = false;
            entity.insert(sun);
        }
    }
}

pub(super) fn scene_set_shadow_quality(
    context: FunctionCallContext,
    level: u32,
) -> Result<bool, InteropError> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    return context.world()?.with_world_mut(|world| {
        use bevy::light::DirectionalLightShadowMap;

        let Some(&size) = [0, 512, 1024, 2048, 4096].get(level as usize) else {
            return false;
        };
        let Some(mut map) = world.get_resource_mut::<DirectionalLightShadowMap>() else {
            return false;
        };
        if size != 0 && map.size != size {
            map.size = size;
        }
        for (mut light, muted) in world
            .query::<(&mut DirectionalLight, Option<&mut MutedSun>)>()
            .iter_mut(world)
        {
            if let Some(mut muted) = muted {
                muted.shadows = size != 0;
            } else {
                light.shadow_maps_enabled = size != 0;
            }
        }
        true
    });
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = (context, level);
        Ok(false)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FogSpec {
    color: [f32; 4],
    start: f32,
    end: f32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EnvironmentSpec {
    ambient: [f32; 3],
    brightness: f32,
    sun: [f32; 3],
    illuminance: f32,
    direction: [f32; 3],
    background: [f32; 3],
    fog: Option<FogSpec>,
    #[serde(default)]
    shadows: bool,
}

pub(super) fn exclude_unlit_and_transparent_shadow_casters(
    mut commands: Commands,
    materials: Option<Res<Assets<StandardMaterial>>>,
    meshes: Query<
        (Entity, &MeshMaterial3d<StandardMaterial>),
        Added<MeshMaterial3d<StandardMaterial>>,
    >,
) {
    let Some(materials) = materials else { return };
    for (entity, material) in &meshes {
        if materials.get(&material.0).is_some_and(|material| {
            material.unlit || !matches!(material.alpha_mode, AlphaMode::Opaque | AlphaMode::Mask(_))
        }) {
            commands.entity(entity).insert(NotShadowCaster);
        }
    }
}

pub(super) fn scene_set_environment(
    context: FunctionCallContext,
    json: String,
) -> Result<bool, InteropError> {
    if json.len() > 4096 {
        return Ok(false);
    }
    let Ok(spec) = serde_json::from_str::<EnvironmentSpec>(&json) else {
        return Ok(false);
    };
    let color_valid = |values: &[f32]| {
        values
            .iter()
            .all(|v| v.is_finite() && (0.0..=1.0).contains(v))
    };
    let direction = Vec3::from_array(spec.direction);
    if !color_valid(&spec.ambient)
        || !color_valid(&spec.sun)
        || !color_valid(&spec.background)
        || !spec.brightness.is_finite()
        || !(0.0..=10000.0).contains(&spec.brightness)
        || !spec.illuminance.is_finite()
        || !(0.0..=200000.0).contains(&spec.illuminance)
        || !direction.is_finite()
        || !direction.length_squared().is_finite()
        || direction.length_squared() < 1e-8
        || spec.fog.as_ref().is_some_and(|fog| {
            !color_valid(&fog.color)
                || !fog.start.is_finite()
                || !fog.end.is_finite()
                || fog.start < 0.0
                || fog.end <= fog.start
        })
    {
        return Ok(false);
    }
    context.world()?.with_world_mut(|world| {
        let cameras: Vec<_> = world
            .query_filtered::<Entity, With<Camera3d>>()
            .iter(world)
            .collect();
        if cameras.is_empty() {
            return false;
        }
        let [r, g, b] = spec.ambient;
        world.insert_resource(GlobalAmbientLight {
            color: Color::srgb(r, g, b),
            brightness: spec.brightness,
            ..default()
        });
        let [r, g, b] = spec.background;
        world.insert_resource(ClearColor(Color::srgb(r, g, b)));
        let rotation = Transform::from_translation(direction)
            .looking_at(
                Vec3::ZERO,
                if direction.normalize().dot(Vec3::Y).abs() > 0.999 {
                    Vec3::Z
                } else {
                    Vec3::Y
                },
            )
            .rotation;
        for (mut light, mut transform, muted) in world
            .query::<(&mut DirectionalLight, &mut Transform, Option<&mut MutedSun>)>()
            .iter_mut(world)
        {
            let [r, g, b] = spec.sun;
            light.color = Color::srgb(r, g, b);
            if let Some(mut muted) = muted {
                muted.illuminance = spec.illuminance;
                muted.shadows = spec.shadows;
            } else {
                light.illuminance = spec.illuminance;
                light.shadow_maps_enabled = spec.shadows;
            }
            transform.rotation = rotation;
        }
        for camera in cameras {
            let mut entity = world.entity_mut(camera);
            if let Some(fog) = &spec.fog {
                let [r, g, b, a] = fog.color;
                entity.insert(DistanceFog {
                    color: Color::srgba(r, g, b, a),
                    falloff: FogFalloff::Linear {
                        start: fog.start,
                        end: fog.end,
                    },
                    ..default()
                });
            } else {
                entity.remove::<DistanceFog>();
            }
        }
        true
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy_mod_scripting::{
        asset::{Language, ScriptAsset},
        bindings::{AppScriptFunctionRegistry, CurrentScriptAttachment, WorldGuard},
        script::ScriptAttachment,
    };

    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    #[test]
    fn shadow_quality_updates_directional_light_and_shadow_map_together() -> Result<(), InteropError>
    {
        use bevy::light::DirectionalLightShadowMap;

        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        world.init_resource::<DirectionalLightShadowMap>();
        let light = world.spawn(DirectionalLight::default()).id();
        let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment::default());
        WorldGuard::with_static_guard(&mut world, cache, |guard| {
            let context = FunctionCallContext::new(Language::Unknown);
            assert!(scene_set_shadow_quality(context.clone(), 1)?);
            assert!(!scene_set_shadow_quality(context.clone(), 5)?);
            guard.with_world(|world| {
                assert_eq!(world.resource::<DirectionalLightShadowMap>().size, 512);
                assert!(
                    world
                        .get::<DirectionalLight>(light)
                        .unwrap()
                        .shadow_maps_enabled
                );
            })?;
            assert!(scene_set_shadow_quality(context, 0)?);
            Ok::<(), InteropError>(())
        })?;
        assert!(
            !world
                .get::<DirectionalLight>(light)
                .unwrap()
                .shadow_maps_enabled
        );
        Ok(())
    }

    #[test]
    fn gltf_sky_and_weather_are_excluded_but_cutout_foliage_casts_shadows() {
        let mut app = App::new();
        app.init_resource::<Assets<StandardMaterial>>();
        app.add_systems(Update, exclude_unlit_and_transparent_shadow_casters);
        let mut spawn = |material: StandardMaterial| {
            let handle = app
                .world_mut()
                .resource_mut::<Assets<StandardMaterial>>()
                .add(material);
            app.world_mut().spawn(MeshMaterial3d(handle)).id()
        };
        let sky = spawn(StandardMaterial {
            unlit: true,
            ..default()
        });
        let weather = spawn(StandardMaterial {
            alpha_mode: AlphaMode::Blend,
            ..default()
        });
        let foliage = spawn(StandardMaterial {
            alpha_mode: AlphaMode::Mask(0.5),
            ..default()
        });
        app.update();
        assert!(app.world().get::<NotShadowCaster>(sky).is_some());
        assert!(app.world().get::<NotShadowCaster>(weather).is_some());
        assert!(app.world().get::<NotShadowCaster>(foliage).is_none());
    }

    #[test]
    fn environment_updates_real_resources_and_rejects_invalid_values_transactionally()
    -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        let camera = world.spawn(Camera3d::default()).id();
        let sun = world.spawn(DirectionalLight::default()).id();
        let attachment = ScriptAttachment::StaticScript(Handle::<ScriptAsset>::default());
        let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment(Some(attachment)));
        WorldGuard::with_static_guard(&mut world, cache, |guard| {
            let context = FunctionCallContext::new(Language::Unknown);
            let valid = r#"{"ambient":[0.2,0.3,0.4],"brightness":350,"sun":[0.2,0.2,0.3],"illuminance":6000,"direction":[-1,2,1],"background":[0.3,0.4,1],"fog":{"color":[0.1,0.2,0.3,0.5],"start":20,"end":160},"shadows":true}"#;
            assert!(scene_set_environment(context.clone(), valid.into())?);
            for invalid in [
                valid.replace("6000", "-1"),
                valid.replace("160", "10"),
                valid.replace("0.2,0.3,0.4", "2,0.3,0.4"),
                valid.replace("-1,2,1", "0,0,0"),
                "{}".into(),
            ] {
                assert!(!scene_set_environment(context.clone(), invalid)?);
            }
            guard.with_world(|world| {
                assert_eq!(world.resource::<GlobalAmbientLight>().brightness, 350.0);
                assert!(
                    world
                        .get::<DirectionalLight>(sun)
                        .unwrap()
                        .shadow_maps_enabled
                );
                assert!(matches!(
                    world.get::<DistanceFog>(camera).unwrap().falloff,
                    FogFalloff::Linear {
                        start: 20.0,
                        end: 160.0
                    }
                ));
            })?;
            assert!(scene_set_environment(
                context,
                valid
                    .replace(
                        r#"{"color":[0.1,0.2,0.3,0.5],"start":20,"end":160}"#,
                        "null"
                    )
                    .replace(r#","shadows":true"#, "")
            )?);
            guard.with_world(|world| {
                assert!(world.get::<DistanceFog>(camera).is_none());
                assert!(
                    !world
                        .get::<DirectionalLight>(sun)
                        .unwrap()
                        .shadow_maps_enabled
                );
            })
        })
    }
}
