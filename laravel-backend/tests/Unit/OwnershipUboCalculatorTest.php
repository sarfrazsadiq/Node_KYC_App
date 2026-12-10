<?php

namespace Tests\Unit;

use App\Models\OwnershipEdge;
use App\Models\OwnershipNode;
use App\Modules\Ownership\Services\OwnershipUboCalculator;
use Illuminate\Support\Collection;
use PHPUnit\Framework\TestCase;

final class OwnershipUboCalculatorTest extends TestCase
{
    public function test_deduplicates_converging_multi_layer_paths_and_separates_legal_control(): void
    {
        $target = new OwnershipNode(['node_type' => 'TARGET_COMPANY', 'name' => 'Target Co', 'jurisdiction' => 'EU']);
        $target->id = 'n-target';

        $holdA = new OwnershipNode(['node_type' => 'INTERMEDIATE_ENTITY', 'name' => 'HoldCo A', 'jurisdiction' => 'LU']);
        $holdA->id = 'n-a';

        $holdB = new OwnershipNode(['node_type' => 'INTERMEDIATE_ENTITY', 'name' => 'HoldCo B', 'jurisdiction' => 'NL']);
        $holdB->id = 'n-b';

        // Alice owns 30% of HoldCo A (50% of Target) = 15% AND 40% of HoldCo B (40% of Target) = 16% -> Total 31%
        $alice = new OwnershipNode(['node_type' => 'INDIVIDUAL', 'name' => 'Alice', 'jurisdiction' => 'DE', 'is_director' => true]);
        $alice->id = 'n-alice';

        // Bob owns 0% equity but holds BOARD_APPOINTMENT legal control
        $bob = new OwnershipNode(['node_type' => 'INDIVIDUAL', 'name' => 'Bob', 'jurisdiction' => 'DE', 'is_director' => false]);
        $bob->id = 'n-bob';

        $e1 = new OwnershipEdge(['source_node_id' => 'n-a', 'target_node_id' => 'n-target', 'ownership_percent' => 50, 'voting_rights_percent' => 50, 'control_type' => 'EQUITY']);
        $e1->id = 'e1';
        $e2 = new OwnershipEdge(['source_node_id' => 'n-b', 'target_node_id' => 'n-target', 'ownership_percent' => 40, 'voting_rights_percent' => 40, 'control_type' => 'EQUITY']);
        $e2->id = 'e2';
        $e3 = new OwnershipEdge(['source_node_id' => 'n-alice', 'target_node_id' => 'n-a', 'ownership_percent' => 30, 'voting_rights_percent' => 30, 'control_type' => 'EQUITY']);
        $e3->id = 'e3';
        $e4 = new OwnershipEdge(['source_node_id' => 'n-alice', 'target_node_id' => 'n-b', 'ownership_percent' => 40, 'voting_rights_percent' => 40, 'control_type' => 'EQUITY']);
        $e4->id = 'e4';
        $e5 = new OwnershipEdge(['source_node_id' => 'n-bob', 'target_node_id' => 'n-target', 'ownership_percent' => 0, 'voting_rights_percent' => 0, 'control_type' => 'BOARD_APPOINTMENT']);
        $e5->id = 'e5';

        $calc = new OwnershipUboCalculator();
        $results = $calc->compute(
            new Collection([$target, $holdA, $holdB, $alice, $bob]),
            new Collection([$e1, $e2, $e3, $e4, $e5]),
            25.0
        );

        $byName = collect($results)->keyBy('name');
        $this->assertEquals(31.0, $byName['Alice']['effectiveEconomicOwnershipPercent']);
        $this->assertTrue($byName['Alice']['qualifiesAsUbo']);
        $this->assertCount(2, $byName['Alice']['paths']);

        $this->assertEquals(0.0, $byName['Bob']['effectiveEconomicOwnershipPercent']);
        $this->assertTrue($byName['Bob']['hasLegalControl']);
        $this->assertTrue($byName['Bob']['qualifiesAsUbo']);
    }
}
