from src.seed import gaps


def ent(prop, value):
    return {"claims": {prop: [{"rank": "normal", "mainsnak": {"datavalue": {"value": value}}}]}}


def test_wikidata_units_are_converted():
    assert gaps.wikidata_value(ent("P2048", {"amount": "+70", "unit": "http://www.wikidata.org/entity/Q11573"}), "P2048", "length") == 70
    assert gaps.wikidata_value(ent("P2048", {"amount": "+100", "unit": "http://www.wikidata.org/entity/Q3710"}), "P2048", "length") == 30.48
    assert gaps.wikidata_value(ent("P2067", {"amount": "+549", "unit": "http://www.wikidata.org/entity/Q191118"}), "P2067", "mass") == 549000
    assert gaps.wikidata_value(ent("P2067", {"amount": "+5", "unit": "http://www.wikidata.org/entity/Q999"}), "P2067", "mass") is None  # unknown unit
    assert gaps.wikidata_value(ent("P571", {"time": "+1958-10-01T00:00:00Z"}), "P571", "year") == 1958


def test_plausibility_rejects_nonsense():
    assert gaps.plausible("height_m", 70, (3, 150), "length")
    assert not gaps.plausible("height_m", 7000, (3, 150), "length")
    assert not gaps.plausible("height_m", "tall", (3, 150), "length")


def test_value_must_be_in_the_quote():
    assert any(v in "it stands 70 m tall" for v in gaps._num_variants(70))
    assert any(v in "payload of 22.8 t to leo" for v in gaps._num_variants(22800))
    assert any(v in "mass 549,054 kg" for v in gaps._num_variants(549054))


def test_untrusted_or_quoteless_answers_are_rejected():
    class C:  # never called for these
        pass
    assert not gaps.verify(C(), {"value": 70, "source_url": "https://random-blog.example/x", "quote": "It is 70 m tall, a big rocket."})[0]
    assert not gaps.verify(C(), {"value": 70, "source_url": "https://www.nasa.gov/x", "quote": ""})[0]


def test_units_normalised_from_ai():
    assert gaps._to_unit("payload_leo_kg", "22.8", "t") == 22800
    assert round(gaps._to_unit("height_m", "100", "ft"), 2) == 30.48
    assert gaps._to_unit("founding_year", "1958", "") == 1958


def test_rocket_mass_must_fit_its_size():
    assert gaps.rocket_density_ok(705_000, 53, 7.4)        # Proton-M, real
    assert not gaps.rocket_density_ok(712.8, 53, 7.4)      # Proton-M with the wrong unit
    assert gaps.rocket_density_ok(549_054, 70, 3.7)        # Falcon 9
    assert gaps.rocket_density_ok(23_000, None, 1.27)      # can't check: allowed
